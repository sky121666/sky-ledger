package model

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/platform/errs"

	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

type HistoryClaim struct {
	Key      string `json:"key"`
	Response string `json:"response"`
}

func IsUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return true
	}
	var sqErr *sqlite.Error
	return errors.As(err, &sqErr) && sqErr.Code()&255 == 19
}

func NextUpdatedAt(prev, nowStamp string) string {
	pt, e1 := time.Parse(time.RFC3339, prev)
	nt, e2 := time.Parse(time.RFC3339, nowStamp)
	if e1 == nil && e2 == nil && !nt.After(pt) {
		return pt.Add(time.Second).UTC().Format(time.RFC3339)
	}
	return nowStamp
}

func CheckBaseVersion(expect, actual string) error {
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

func MissingTransaction(err error) bool {
	var appErr *errs.AppError
	return errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404)
}

func PtrIntEqual(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	return a != nil && b != nil && *a == *b
}

func Digest(v any) string {
	// Inputs here contain only typed JSON primitives, slices and maps.
	raw, _ := json.Marshal(v)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func Fingerprint(t Transaction) string {
	return Digest([]any{t.ID, t.Input, t.CreatedAt, t.UpdatedAt, t.SuspectOfID})
}

func ReconcileBucketKey(dateStr, txType string, amountCents int64) string {
	return dateStr + "|" + txType + "|" + strconv.FormatInt(amountCents, 10)
}

func extractMatchTokens(s string) map[string]struct{} {
	tokens := map[string]struct{}{}
	var word []rune
	var cjk []rune
	flushWord := func() {
		if len(word) >= 2 {
			tokens[strings.ToLower(string(word))] = struct{}{}
		}
		word = word[:0]
	}
	flushCJK := func() {
		for i := 0; i+1 < len(cjk); i++ {
			tokens[string(cjk[i:i+2])] = struct{}{}
		}
		cjk = cjk[:0]
	}
	for _, r := range s {
		switch {
		case unicode.Is(unicode.Han, r):
			flushWord()
			cjk = append(cjk, r)
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			flushCJK()
			word = append(word, r)
		default:
			flushWord()
			flushCJK()
		}
	}
	flushWord()
	flushCJK()
	return tokens
}

func HasSharedToken(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	ta := extractMatchTokens(a)
	if len(ta) == 0 {
		return false
	}
	for tok := range extractMatchTokens(b) {
		if _, ok := ta[tok]; ok {
			return true
		}
	}
	return false
}

func RemarksRelated(a, b string) bool {
	ra, rb := strings.ToLower(strings.TrimSpace(a)), strings.ToLower(strings.TrimSpace(b))
	if ra == "" || rb == "" {
		return false
	}
	if ra == rb || HasSharedToken(ra, rb) {
		return true
	}
	return (utf8.RuneCountInString(ra) >= 2 && strings.Contains(rb, ra)) || (utf8.RuneCountInString(rb) >= 2 && strings.Contains(ra, rb))
}

func CleanCell(s string) string {
	return strings.TrimSpace(strings.Trim(strings.TrimSpace(s), "\t\""))
}

// ParseYuanCents converts currency strings like "¥1,234.56" or "28.5" to positive integer cents without float64.
func ParseYuanCents(raw string) (int64, error) {
	s := CleanCell(raw)
	s = strings.NewReplacer("¥", "", "￥", "", ",", "", " ", "", "\t", "").Replace(s)
	s = strings.TrimPrefix(s, "+")
	s = strings.TrimPrefix(s, "-")
	if s == "" {
		return 0, errs.Invalid()
	}
	whole, frac, hasDot := strings.Cut(s, ".")
	if whole == "" {
		whole = "0"
	}
	for _, r := range whole + frac {
		if r < '0' || r > '9' {
			return 0, errs.Invalid()
		}
	}
	if hasDot && len(frac) > 2 {
		frac = frac[:2]
	}
	for len(frac) < 2 {
		frac += "0"
	}
	w, err := strconv.ParseInt(whole, 10, 64)
	f, err2 := strconv.ParseInt(frac, 10, 64)
	if err != nil || err2 != nil || w > (1<<62)/100 || w*100+f <= 0 {
		return 0, errs.Invalid()
	}
	return w*100 + f, nil
}

func ValidateSyncKey(raw string) (string, error) {
	k := strings.TrimSpace(raw)
	if utf8.RuneCountInString(k) > 128 || len(k) > 256 {
		return "", errs.BadRequest("幂等键或外部单号过长（最多 128 字符）")
	}
	return k, nil
}

func NormalizeExternalSource(raw string) (string, error) {
	s, err := ValidateSyncKey(raw)
	return strings.ToLower(s), err
}
