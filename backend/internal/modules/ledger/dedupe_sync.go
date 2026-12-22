package ledger

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

type suspectCandidate struct {
	ID          int64  `json:"id"`
	AccountID   int64  `json:"account_id"`
	ToAccountID *int64 `json:"to_account_id"`
	OccurredOn  string `json:"occurred_on"`
	Remark      string `json:"remark"`
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return true
	}
	var sqErr *sqlite.Error
	return errors.As(err, &sqErr) && sqErr.Code()&255 == 19
}

func validateSyncKey(raw string) (string, error) {
	k := strings.TrimSpace(raw)
	if utf8.RuneCountInString(k) > 128 || len(k) > 256 {
		return "", errs.BadRequest("幂等键或外部单号过长（最多 128 字符）")
	}
	return k, nil
}

func normalizeExternalSource(raw string) (string, error) {
	s, err := validateSyncKey(raw)
	return strings.ToLower(s), err
}

func expectedUpdatedAt(c *httpx.C, bodyVal string) string {
	if s := strings.TrimSpace(bodyVal); s != "" {
		return s
	}
	if s := strings.TrimSpace(c.GetHeader("If-Unmodified-Since")); s != "" {
		return s
	}
	return strings.TrimSpace(c.Query("base_updated_at"))
}

func checkBaseVersion(expect, actual string) error {
	expect = strings.TrimSpace(expect)
	actual = strings.TrimSpace(actual)
	if expect == "" || actual == "" {
		return nil
	}
	if et, e1 := time.Parse(time.RFC3339Nano, expect); e1 == nil {
		if at, e2 := time.Parse(time.RFC3339Nano, actual); e2 == nil {
			if et.Equal(at) {
				return nil
			}
			return errs.Conflict("该交易已被其他设备修改，请先同步最新数据")
		}
	}
	if expect != actual {
		return errs.Conflict("该交易已被其他设备修改，请先同步最新数据")
	}
	return nil
}

// FindByDedupKey checks whether a transaction already exists for client_key or external_ref.
func FindByDedupKey(q db.Query, clientKey, externalSource, externalRef string) (Transaction, bool, error) {
	clientKey = strings.TrimSpace(clientKey)
	externalSource = strings.ToLower(strings.TrimSpace(externalSource))
	externalRef = strings.TrimSpace(externalRef)
	if clientKey != "" {
		tx, err := db.One[Transaction](q, Select+"where t.client_key=?", clientKey)
		if err == nil {
			return tx, true, nil
		}
		var appErr *errs.AppError
		if !errors.As(err, &appErr) || appErr.Status != 404 {
			return Transaction{}, false, err
		}
	}
	state, err := resolveExternalOrder(q, externalSource, externalRef, false)
	if err != nil || state.LiveID == 0 {
		return Transaction{}, false, err
	}
	tx, err := get(q, state.LiveID)
	return tx, err == nil, err
}

func dedupPayloadConflicts(existing Transaction, incoming Input) bool {
	if incoming.Type != "" && existing.Type != incoming.Type {
		return true
	}
	if incoming.AmountCents > 0 && existing.AmountCents != incoming.AmountCents {
		return true
	}
	if incoming.AccountID > 0 && existing.AccountID != incoming.AccountID {
		return true
	}
	if incoming.ToAccountID != nil && !ptrIntEqual(existing.ToAccountID, incoming.ToAccountID) {
		return true
	}
	if strings.TrimSpace(incoming.OccurredOn) != "" && existing.OccurredOn != incoming.OccurredOn {
		return true
	}
	return false
}

// CheckReplay verifies explicit transaction fields even for a response found
// by an older Idempotency-Key entry rather than the live client_key.
func (t Transaction) CheckReplay(b Input) error {
	if dedupPayloadConflicts(t, b) {
		return errs.Conflict("幂等键或外部单号已用于不同交易")
	}
	return nil
}

func findLegacyTxRequest(q db.Query, key string) (Transaction, bool, error) {
	var saved string
	err := q.QueryRow("select response from requests where key=?", key).Scan(&saved)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Transaction{}, false, nil
		}
		return Transaction{}, false, err
	}
	var tx Transaction
	if json.Unmarshal([]byte(saved), &tx) != nil || tx.ID <= 0 {
		return Transaction{}, false, nil
	}
	live, err := get(q, tx.ID)
	if err != nil {
		var appErr *errs.AppError
		if errors.As(err, &appErr) && appErr.Status == 404 {
			return Transaction{}, false, nil
		}
		return Transaction{}, false, err
	}
	return live, true, nil
}

// CheckDedup applies the same validation, alias resolution and conflict checks
// as CreateWithDedup, without writing or reserving a key.
func CheckDedup(q db.Query, b Input, headerKey string) (Transaction, bool, error) {
	existing, found, err := checkDedup(q, &b, strings.TrimSpace(headerKey))
	if err == nil && found {
		err = existing.CheckReplay(b)
	}
	return existing, found, err
}

func checkDedup(q db.Query, b *Input, headerKey string) (Transaction, bool, error) {
	_, err := validateSyncKey(headerKey)
	if err != nil {
		return Transaction{}, false, err
	}
	if strings.TrimSpace(b.ClientKey) == "" && headerKey != "" {
		b.ClientKey = headerKey
	}
	if b.ClientKey, err = validateSyncKey(b.ClientKey); err != nil {
		return Transaction{}, false, err
	}
	if b.ExternalRef, err = validateSyncKey(b.ExternalRef); err != nil {
		return Transaction{}, false, err
	}
	if b.ExternalSource, err = normalizeExternalSource(b.ExternalSource); err != nil {
		return Transaction{}, false, err
	}
	if existing, found, err := FindByDedupKey(q, b.ClientKey, b.ExternalSource, b.ExternalRef); err != nil {
		return Transaction{}, false, err
	} else if found {
		if err := existing.CheckReplay(*b); err != nil {
			return Transaction{}, false, err
		}
		return existing, true, nil
	}
	if headerKey != "" {
		return findLegacyTxRequest(q, headerKey)
	}
	return Transaction{}, false, nil
}

// CreateWithDedup inserts a transaction with hard client_key/external_ref/Idempotency-Key deduplication.
func CreateWithDedup(c *httpx.C, b Input, headerKey string) (Transaction, bool, error) {
	headerKey = strings.TrimSpace(headerKey)
	if existing, found, err := checkDedup(c.Q, &b, headerKey); found || err != nil {
		return existing, found, err
	}
	if _, err := c.Q.Exec("savepoint dedup_create"); err != nil {
		return Transaction{}, false, err
	}
	t, err := writeWithBase(c, 0, b, "")
	if err != nil {
		_, _ = c.Q.Exec("rollback to dedup_create")
		_, _ = c.Q.Exec("release dedup_create")
		if isUniqueViolation(err) {
			if existing, found, ferr := FindByDedupKey(c.Q, b.ClientKey, b.ExternalSource, b.ExternalRef); ferr == nil && found {
				if err := existing.CheckReplay(b); err != nil {
					return Transaction{}, false, err
				}
				return existing, true, nil
			}
		}
		return Transaction{}, false, err
	}
	_, _ = c.Q.Exec("release dedup_create")
	if headerKey != "" {
		if raw, e := json.Marshal(t); e == nil {
			if _, e = c.Q.Exec("insert into requests(key,response) values(?,?) on conflict (key) do update set response=excluded.response", headerKey, string(raw)); e != nil {
				return Transaction{}, false, e
			}
		}
	}
	return t, false, nil
}

func remarksRelated(a, b string) bool {
	ra, rb := strings.ToLower(strings.TrimSpace(a)), strings.ToLower(strings.TrimSpace(b))
	if ra == "" || rb == "" {
		return false
	}
	if ra == rb || hasSharedToken(ra, rb) {
		return true
	}
	return (utf8.RuneCountInString(ra) >= 2 && strings.Contains(rb, ra)) || (utf8.RuneCountInString(rb) >= 2 && strings.Contains(ra, rb))
}

func ptrIntEqual(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	return a != nil && b != nil && *a == *b
}

func detectSuspectDuplicate(q db.Query, b Input) (*int64, error) {
	if ignored, err := isDuplicateIgnored(q, b); err != nil || ignored {
		return nil, err
	}
	day, err := httpx.Date(b.OccurredOn, time.DateOnly)
	if err != nil {
		return nil, err
	}
	prev := day.AddDate(0, 0, -1).Format(time.DateOnly)
	next := day.AddDate(0, 0, 1).Format(time.DateOnly)
	cands, err := db.Select[suspectCandidate](q, "select id,account_id,to_account_id,occurred_on,remark from transactions where occurred_on between ? and ? and type=? and amount_cents=? and suspect_of_id is null order by id asc", prev, next, b.Type, b.AmountCents)
	if err != nil {
		return nil, err
	}
	inRemark := strings.TrimSpace(b.Remark)
	var fallback *int64
	for _, cand := range cands {
		candRemark := strings.TrimSpace(cand.Remark)
		related := remarksRelated(inRemark, candRemark)
		if inRemark != "" && candRemark != "" && !related {
			continue
		}
		sameAcc := cand.AccountID == b.AccountID && (b.Type != "transfer" || ptrIntEqual(cand.ToAccountID, b.ToAccountID))
		if cand.OccurredOn == b.OccurredOn {
			if sameAcc || related {
				id := cand.ID
				return &id, nil
			}
		} else if fallback == nil && sameAcc && inRemark != "" && candRemark != "" && related {
			id := cand.ID
			fallback = &id
		}
	}
	return fallback, nil
}
