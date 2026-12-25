package liabilities

import (
	"math"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type cardSettings struct {
	Version            int64  `json:"version"`
	StatementDay       int    `json:"statement_day"`
	DueDay             int    `json:"due_day"`
	MinimumBPS         int64  `json:"minimum_bps"`
	MinimumFloorCents  int64  `json:"minimum_floor_cents"`
	OpeningCents       int64  `json:"opening_cents"`
	ManualMinimumCents *int64 `json:"manual_minimum_cents"`
}

func cardAccount(c *httpx.C) (accounts.Account, error) {
	a, err := accounts.Get(c.Q, c.ID)
	if err != nil {
		return a, err
	}
	if a.Type != "credit" || a.IsArchived {
		return a, errs.BadRequest("请选择未归档的信用卡账户")
	}
	return a, nil
}

func getCard(c *httpx.C) (any, error) {
	asOf, err := httpx.Date(c.DefaultQuery("as_of", c.Today()), time.DateOnly)
	if err != nil || asOf.Year() < 2 || asOf.Format(time.DateOnly) > c.Today() {
		return nil, errs.BadRequest("查询日期无效或晚于今天")
	}
	a, err := cardAccount(c)
	if err != nil {
		return nil, err
	}
	return readCard(c.Q, a, asOf)
}

func readCard(q db.Query, a accounts.Account, asOf time.Time) (any, error) {
	rows, err := db.Select[struct {
		cardSettings
		ManualStatementOn string `json:"manual_statement_on"`
	}](q, `select version,statement_day,due_day,minimum_bps,minimum_floor_cents,
		opening_cents,manual_minimum_cents,manual_statement_on from card_settings where id=?`, a.ID)
	if err != nil {
		return nil, err
	}
	s := cardSettings{StatementDay: 1, DueDay: 20, MinimumBPS: 1000, OpeningCents: a.InitialBalanceCents}
	if len(rows) > 0 {
		s = rows[0].cardSettings
		if rows[0].ManualStatementOn != lastStatement(asOf, s.StatementDay).Format(time.DateOnly) {
			s.ManualMinimumCents = nil
		}
	}
	return buildStatement(q, a, s, asOf)
}

// Settings are estimates only. No account, payment or plan gets written here.
func putCard(c *httpx.C) (any, error) {
	body, err := httpx.Bind[struct {
		Version            *int64 `json:"version"`
		StatementDay       int    `json:"statement_day"`
		DueDay             int    `json:"due_day"`
		MinimumBPS         *int64 `json:"minimum_bps"`
		MinimumFloorCents  *int64 `json:"minimum_floor_cents"`
		OpeningCents       *int64 `json:"opening_cents"`
		ManualMinimumCents *int64 `json:"manual_minimum_cents"`
	}](c)
	if err != nil {
		return nil, err
	}
	if body.Version == nil || *body.Version < 0 || *body.Version == math.MaxInt64 ||
		body.StatementDay < 1 || body.StatementDay > 31 || body.DueDay < 1 || body.DueDay > 31 ||
		body.MinimumBPS == nil || *body.MinimumBPS < 0 || *body.MinimumBPS > 10000 ||
		body.MinimumFloorCents == nil || *body.MinimumFloorCents < 0 ||
		(*body.MinimumBPS == 0 && *body.MinimumFloorCents == 0) ||
		body.OpeningCents == nil || *body.OpeningCents < 0 ||
		(body.ManualMinimumCents != nil && *body.ManualMinimumCents < 0) {
		return nil, errs.BadRequest("请检查账单日、还款日、期初欠款和最低还款设置")
	}
	if err = accounts.Lock(c.Q, c.ID); err != nil {
		return nil, err
	}
	a, err := cardAccount(c)
	if err != nil {
		return nil, err
	}
	today, _ := time.Parse(time.DateOnly, c.Today())
	manualOn, manual := "", int64(0)
	if body.ManualMinimumCents != nil {
		manualOn = lastStatement(today, body.StatementDay).Format(time.DateOnly)
		manual = *body.ManualMinimumCents
	}

	// Serialize the initial insert with the account lock, then require a
	// matching revision even if the form has been open for a long time.
	var current int64
	if err = c.Q.QueryRow("select coalesce(max(version),0) from card_settings where id=?", c.ID).Scan(&current); err != nil {
		return nil, err
	}
	if current != *body.Version {
		return nil, errs.Conflict("账单设置已被修改，请刷新后重试")
	}
	_, err = c.Q.Exec(`insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,
		opening_cents,manual_minimum_cents,manual_statement_on,version) values(?,?,?,?,?,?,?,?,?)
		on conflict(id) do update set statement_day=excluded.statement_day,due_day=excluded.due_day,
		minimum_bps=excluded.minimum_bps,minimum_floor_cents=excluded.minimum_floor_cents,
		opening_cents=excluded.opening_cents,manual_minimum_cents=excluded.manual_minimum_cents,
		manual_statement_on=excluded.manual_statement_on,version=excluded.version`, c.ID, body.StatementDay, body.DueDay,
		*body.MinimumBPS, *body.MinimumFloorCents, *body.OpeningCents, manual, manualOn, current+1)
	if err != nil {
		return nil, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "card_settings", c.ID)
	if err != nil {
		return nil, err
	}
	row, err := loadCardSettingsSync(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	row.SyncUID = uid
	if err := appendLiabilitySync(c, "card_settings", c.ID, uid, "upsert", row); err != nil {
		return nil, err
	}
	return readCard(c.Q, a, today)
}

// ValidateCardsBackup allows historical settings even when an account was
// subsequently archived or retyped. A manual minimum must match a real cutoff.
func ValidateCardsBackup(q db.Query) error {
	rows, err := q.Query("select statement_day,manual_statement_on from card_settings where manual_statement_on<>''")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var day int
		var date string
		if err = rows.Scan(&day, &date); err != nil {
			return err
		}
		t, e := httpx.Date(date, time.DateOnly)
		if e != nil || t.Year() < 1 || !monthDay(t, 0, day).Equal(t) {
			return errs.Invalid()
		}
	}
	return rows.Err()
}
