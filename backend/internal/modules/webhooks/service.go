package webhooks

import (
	"cmp"
	"database/sql"
	"strings"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func (in QuickRecordInput) direct() bool {
	return in.AmountCents > 0 || strings.TrimSpace(in.Amount) != ""
}

// For a text replay only explicit fields constrain the match. A previous AI
// result cannot be reconstructed reliably by locally guessing an amount or date.
func (in QuickRecordInput) candidate(c *httpx.C, tok Token, draft *ai.Draft) (ledger.Input, error) {
	b := ledger.Input{
		ToAccountID: in.ToAccountID, Tags: in.Tags, OccurredOn: strings.TrimSpace(in.OccurredOn),
		Remark: strings.TrimSpace(in.Remark), ClientKey: strings.TrimSpace(in.ClientKey),
		ExternalSource: strings.TrimSpace(in.ExternalSource), ExternalRef: strings.TrimSpace(in.ExternalRef),
	}
	if b.OccurredOn != "" {
		if _, err := httpx.Date(b.OccurredOn, time.DateOnly); err != nil {
			return b, err
		}
	}
	var err error
	if b.AccountID, err = in.explicitAccount(c.Q); err != nil {
		return b, err
	}
	var suggestedID *int64
	switch {
	case in.direct():
		b.Type = cmp.Or(strings.TrimSpace(in.Type), "expense")
		if !httpx.In(b.Type, "expense income transfer") {
			return b, errs.Invalid()
		}
		b.AmountCents = in.AmountCents
		if b.AmountCents <= 0 {
			if b.AmountCents, err = parseAmountString(in.Amount); err != nil {
				return b, err
			}
		}
		b.OccurredOn = cmp.Or(b.OccurredOn, c.Today())
	case strings.TrimSpace(in.Text) == "":
		return b, errs.BadRequest("请提供 text 或 amount_cents")
	case draft == nil:
		return b, nil
	default:
		if draft.AmountCents <= 0 {
			return b, errs.BadRequest("未识别到有效金额")
		}
		b.Type, b.AmountCents = draft.Type, draft.AmountCents
		b.OccurredOn, b.Remark = cmp.Or(b.OccurredOn, draft.OccurredOn), cmp.Or(b.Remark, draft.Remark)
		b.CategoryID, suggestedID = draft.SuggestedCategoryID, draft.SuggestedAccountID
	}
	if b.AccountID == 0 {
		if b.AccountID, err = fallbackAccount(c.Q, suggestedID, tok.DefaultAccountID); err != nil {
			return b, err
		}
	}
	if in.CategoryID != nil || strings.TrimSpace(in.CategoryName) != "" {
		b.CategoryID = resolveCategoryID(c.Q, b.Type, in.CategoryID, in.CategoryName)
	}
	return b, nil
}

func (p *pendingRecords) handleQuickRecord(c *httpx.C, write httpx.Write, plain string, tok Token) (string, ledger.Transaction, error) {
	var tx ledger.Transaction
	in, err := httpx.Bind[QuickRecordInput](c)
	if err != nil {
		return "", tx, err
	}
	revision, err := db.ImportRevision(c.Q)
	if err != nil {
		return "", tx, err
	}
	headerKey := strings.TrimSpace(c.GetHeader("Idempotency-Key"))
	source := "direct"
	if !in.direct() {
		source = "local"
		release, waited, err := p.acquire(c.Request.Context(), c.BookID, in, headerKey)
		if err != nil {
			return "", tx, err
		}
		defer release()
		if waited {
			if tok, err = findActiveByPlain(c.Q, plain, false); err != nil {
				return "", tx, err
			}
			if err = checkRevision(c.Q, revision); err != nil {
				return "", tx, err
			}
		}
	}
	pre, err := in.candidate(c, tok, nil)
	if err != nil {
		return "", tx, err
	}
	if existing, found, err := ledger.CheckDedup(c.Q, pre, headerKey); found || err != nil {
		return source, existing, err
	}

	var draft ai.Draft
	var providerID int64
	if !in.direct() {
		source, draft, providerID, err = ai.ParseQuickTextForWrite(c, strings.TrimSpace(in.Text))
		if err != nil {
			return "", tx, err
		}
	}
	_, err = write(func(c *httpx.C) (any, error) {
		active, err := findActiveByPlain(c.Q, plain, true)
		if err != nil {
			return nil, err
		}
		// Match the restore table lock before rechecking the revision. Other
		// ordinary writers remain compatible with ROW EXCLUSIVE on Postgres.
		if db.IsPostgres(c.Q) {
			if _, err = c.Q.Exec("lock table accounts in row exclusive mode nowait"); err != nil {
				return nil, errs.Conflict("账本正在更新，请稍后重试")
			}
		}
		if err = checkRevision(c.Q, revision); err != nil {
			return nil, err
		}
		if providerID != 0 {
			if err = checkProvider(c.Q, providerID); err != nil {
				return nil, err
			}
		}
		expectedID, err := in.lockAccounts(c.Q, pre.AccountID, draft.SuggestedAccountID, active.DefaultAccountID)
		if err != nil {
			return nil, err
		}
		b, err := in.candidate(c, active, &draft)
		if err != nil {
			return nil, err
		}
		if expectedID != 0 && b.AccountID != expectedID ||
			pre.AccountID == 0 && draft.SuggestedAccountID == nil && active.DefaultAccountID != tok.DefaultAccountID {
			return nil, errs.Conflict("账户已变化，请重新记账")
		}
		var dup bool
		tx, dup, err = ledger.CreateWithDedup(c, b, headerKey)
		if err != nil {
			return nil, err
		}
		if dup {
			return nil, tx.CheckReplay(b)
		}
		_, err = c.Q.Exec("update webhook_tokens set use_count=use_count+1,last_used_at=? where id=?", c.Stamp(), active.ID)
		return nil, err
	})
	return source, tx, err
}

func checkProvider(q db.Query, id int64) error {
	stmt := "select id from providers where id=? and is_default=1 and allow_data_upload=1"
	if db.IsPostgres(q) {
		stmt += " for share"
	}
	err := q.QueryRow(stmt, id).Scan(&id)
	if err == sql.ErrNoRows {
		return errs.Conflict("AI 服务商已切换或停用，请重新记账")
	}
	return err
}

func checkRevision(q db.Query, expected string) error {
	current, err := db.ImportRevision(q)
	if err != nil {
		return err
	}
	if current != expected {
		return errs.Conflict("账本数据已替换，请核对账户后重新记账")
	}
	return nil
}
