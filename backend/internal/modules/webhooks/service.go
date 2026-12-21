package webhooks

import (
	"database/sql"
	"strings"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func extractBearer(c *httpx.C) string {
	if h := strings.TrimSpace(c.GetHeader("Authorization")); h != "" {
		if tok, ok := strings.CutPrefix(h, "Bearer "); ok {
			return strings.TrimSpace(tok)
		}
	}
	if h := strings.TrimSpace(c.GetHeader("X-Webhook-Token")); h != "" {
		return h
	}
	return ""
}

func resolveAccountID(q db.Query, explicitID *int64, name string, suggestedID *int64, fallbackID int64) (int64, error) {
	if explicitID != nil && *explicitID > 0 {
		return *explicitID, nil
	}
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		var id int64
		err := q.QueryRow("select id from accounts where name=? and is_archived=0 order by id limit 1", trimmed).Scan(&id)
		if err == nil {
			return id, nil
		}
		if err != sql.ErrNoRows {
			return 0, err
		}
	}
	if suggestedID != nil && *suggestedID > 0 {
		var id int64
		err := q.QueryRow("select id from accounts where id=? and is_archived=0", *suggestedID).Scan(&id)
		if err == nil {
			return id, nil
		}
		if err != sql.ErrNoRows {
			return 0, err
		}
	}
	if fallbackID > 0 {
		var id int64
		err := q.QueryRow("select id from accounts where id=? and is_archived=0", fallbackID).Scan(&id)
		if err == nil {
			return id, nil
		}
	}
	var id int64
	if err := q.QueryRow("select id from accounts where is_archived=0 order by sort_order,id limit 1").Scan(&id); err != nil {
		if err == sql.ErrNoRows {
			return 0, errs.BadRequest("请先创建一个可用账户")
		}
		return 0, err
	}
	return id, nil
}

func resolveCategoryID(q db.Query, typ string, explicitID *int64, name string) *int64 {
	if typ == "transfer" {
		return nil
	}
	if explicitID != nil && *explicitID > 0 {
		return explicitID
	}
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		var id int64
		if err := q.QueryRow("select id from categories where type=? and name=? order by id limit 1", typ, trimmed).Scan(&id); err == nil {
			return &id
		}
	}
	return nil
}

func handleQuickRecord(c *httpx.C, tok Token) (string, ledger.Transaction, error) {
	in, err := httpx.Bind[QuickRecordInput](c)
	if err != nil {
		return "", ledger.Transaction{}, err
	}
	headerKey := strings.TrimSpace(c.GetHeader("Idempotency-Key"))
	tags := ledger.Tags{}
	if in.Tags != nil {
		tags = in.Tags
	}
	var source string
	var txIn ledger.Input

	if in.AmountCents > 0 || strings.TrimSpace(in.Amount) != "" {
		source = "direct"
		amount := in.AmountCents
		if amount <= 0 {
			amount, err = parseAmountString(in.Amount)
			if err != nil {
				return "", ledger.Transaction{}, err
			}
		}
		typ := strings.TrimSpace(in.Type)
		if typ == "" {
			typ = "expense"
		}
		if !httpx.In(typ, "expense income transfer") {
			return "", ledger.Transaction{}, errs.Invalid()
		}
		occ := strings.TrimSpace(in.OccurredOn)
		if occ == "" {
			occ = c.Today()
		}
		if _, err = httpx.Date(occ, time.DateOnly); err != nil {
			return "", ledger.Transaction{}, err
		}
		accID, err := resolveAccountID(c.Q, in.AccountID, in.AccountName, nil, tok.DefaultAccountID)
		if err != nil {
			return "", ledger.Transaction{}, err
		}
		txIn = ledger.Input{
			Type:           typ,
			AmountCents:    amount,
			AccountID:      accID,
			ToAccountID:    in.ToAccountID,
			CategoryID:     resolveCategoryID(c.Q, typ, in.CategoryID, in.CategoryName),
			Tags:           tags,
			OccurredOn:     occ,
			Remark:         strings.TrimSpace(in.Remark),
			ClientKey:      strings.TrimSpace(in.ClientKey),
			ExternalSource: strings.TrimSpace(in.ExternalSource),
			ExternalRef:    strings.TrimSpace(in.ExternalRef),
		}
	} else if strings.TrimSpace(in.Text) != "" {
		var draft ai.Draft
		source, draft, err = ai.ParseQuickText(c, strings.TrimSpace(in.Text))
		if err != nil {
			return "", ledger.Transaction{}, err
		}
		if draft.AmountCents <= 0 {
			return "", ledger.Transaction{}, errs.BadRequest("未识别到有效金额")
		}
		occ := draft.OccurredOn
		if s := strings.TrimSpace(in.OccurredOn); s != "" {
			if _, err = httpx.Date(s, time.DateOnly); err != nil {
				return "", ledger.Transaction{}, err
			}
			occ = s
		}
		resolvedAcc, err := resolveAccountID(c.Q, in.AccountID, in.AccountName, draft.SuggestedAccountID, tok.DefaultAccountID)
		if err != nil {
			return "", ledger.Transaction{}, err
		}
		catID := draft.SuggestedCategoryID
		if in.CategoryID != nil || strings.TrimSpace(in.CategoryName) != "" {
			catID = resolveCategoryID(c.Q, draft.Type, in.CategoryID, in.CategoryName)
		}
		remark := strings.TrimSpace(in.Remark)
		if remark == "" {
			remark = draft.Remark
		}
		txIn = ledger.Input{
			Type:           draft.Type,
			AmountCents:    draft.AmountCents,
			AccountID:      resolvedAcc,
			ToAccountID:    in.ToAccountID,
			CategoryID:     catID,
			Tags:           tags,
			OccurredOn:     occ,
			Remark:         remark,
			ClientKey:      strings.TrimSpace(in.ClientKey),
			ExternalSource: strings.TrimSpace(in.ExternalSource),
			ExternalRef:    strings.TrimSpace(in.ExternalRef),
		}
	} else {
		return "", ledger.Transaction{}, errs.BadRequest("请提供 text 或 amount_cents")
	}

	tx, dup, err := ledger.CreateWithDedup(c, txIn, headerKey)
	if err != nil {
		return "", ledger.Transaction{}, err
	}
	if !dup {
		if _, err = c.Q.Exec("update webhook_tokens set use_count=use_count+1,last_used_at=? where id=?", c.Stamp(), tok.ID); err != nil {
			return "", ledger.Transaction{}, err
		}
	}
	return source, tx, nil
}
