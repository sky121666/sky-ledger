package ledger

import (
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type bankStoredLink struct {
	bankClaim
	Released string `json:"released_at"`
	Date     string `json:"occurred_on"`
	Amount   int64  `json:"amount_cents"`
	Type     string `json:"type"`
}

// ValidateBankBackup verifies immutable audit snapshots and the active claims
// that guard live transactions. Released links may refer to a removed entry.
func ValidateBankBackup(q db.Query) error {
	links, err := db.Select[bankStoredLink](q, `select l.report_id,l.transaction_id,l.row_key,l.released_at,
		coalesce(t.occurred_on,'') as occurred_on,coalesce(t.amount_cents,0) as amount_cents,
		case when t.type='income' or t.to_account_id=l.account_id then 'income' else 'expense' end as type
		from bank_links l left join transactions t on l.transaction_id=t.id and (t.account_id=l.account_id or t.to_account_id=l.account_id)`)
	if err != nil {
		return err
	}
	byReport := map[int64]map[int64]bankStoredLink{}
	for _, l := range links {
		if l.Released != "" {
			if _, err = time.Parse(time.RFC3339, l.Released); err != nil {
				return errs.Invalid()
			}
		}
		if byReport[l.Report] == nil {
			byReport[l.Report] = map[int64]bankStoredLink{}
		}
		byReport[l.Report][l.ID] = l
	}
	rows, err := q.Query("select " + bankSummarySQL + ",details from bank_reports order by id")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var m bankSummary
		var raw string
		if err = rows.Scan(&m.ID, &m.AccountID, &m.Name, &m.Start, &m.End, &m.Closing, &m.Ledger, &m.Difference, &m.Imported, &m.Created, &raw); err != nil {
			return err
		}
		var r bankReport
		d := json.NewDecoder(strings.NewReader(raw))
		d.DisallowUnknownFields()
		if !json.Valid([]byte(raw)) || d.Decode(&r) != nil || r.ID != 0 || r.Expires != "" || r.Token != "" {
			return errs.Invalid()
		}
		r.ID = m.ID
		if r.bankSummary != m || !r.validBackup(byReport[m.ID]) {
			return errs.Invalid()
		}
		delete(byReport, m.ID)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if len(byReport) > 0 {
		return errs.Invalid()
	}
	return nil
}

func (r bankReport) validEntry(e bankEntry) bool {
	_, err := httpx.Date(e.OccurredOn, time.DateOnly)
	return err == nil && e.OccurredOn >= r.Start && e.OccurredOn <= r.End && e.Amount > 0 && e.Amount <= bankMaxCents && httpx.In(e.Type, "expense income")
}

func (r bankReport) validBackup(links map[int64]bankStoredLink) bool {
	if len(r.Lines) < 1 || len(r.Lines) > bankMaxRows || r.Transactions == nil || len(r.Transactions) > bankMaxTransactions || r.Outside < 0 || r.Outside > bankMaxRows-len(r.Lines) {
		return false
	}
	if _, err := httpx.Date(r.Start, time.DateOnly); err != nil {
		return false
	}
	if _, err := httpx.Date(r.End, time.DateOnly); err != nil {
		return false
	}
	if _, err := time.Parse(time.RFC3339, r.Created); err != nil {
		return false
	}
	for _, n := range []int64{r.Before, r.Ledger, r.Closing, r.Difference} {
		if n > bankMaxCents || n < -bankMaxCents {
			return false
		}
	}
	if r.Difference != r.Closing-r.Ledger || r.Debt && r.Closing < 0 {
		return false
	}
	txs := map[int64]bankTx{}
	for _, t := range r.Transactions {
		if !r.validEntry(t.bankEntry) || t.ID <= 0 || txs[t.ID].ID != 0 || !httpx.In(t.Status, "linked extra duplicate previous") {
			return false
		}
		txs[t.ID] = t
	}
	count, last := 0, 0
	balance := r.Before
	seen := map[string]int{}
	for _, ln := range r.Lines {
		if !r.validEntry(ln.bankEntry) || ln.LineNo <= last || ln.ReleasedAt != "" || !httpx.In(ln.Status, "missing matched duplicate") {
			return false
		}
		last = ln.LineNo
		if ln.Action == "ignore" && (ln.TransactionID != 0) != (ln.PriorID != 0) {
			return false
		}
		if ln.Locked && (ln.Status != "duplicate" || ln.Action != "ignore") {
			return false
		}
		ln.identify(r.AccountID, seen)
		if ln.Action == "ignore" {
			continue
		}
		l, ok := links[ln.TransactionID]
		if !ok || l.Key != ln.key || ln.Locked || ln.PriorID != 0 {
			return false
		}
		delete(links, ln.TransactionID)
		date := ln.OccurredOn
		switch ln.Action {
		case "link":
			tx := txs[ln.TransactionID]
			if tx.Status != "linked" || !ln.compatible(tx) {
				return false
			}
			date = tx.OccurredOn
			delete(txs, tx.ID)
		case "create":
			n := ln.Amount
			if (ln.Type == "expense") != r.Debt {
				n = -n
			}
			balance += n
			if balance > bankMaxCents || balance < -bankMaxCents {
				return false
			}
			count++
		default:
			return false
		}
		if l.Released == "" && (l.Amount != ln.Amount || l.Type != ln.Type || l.Date != date) {
			return false
		}
	}
	for _, tx := range txs {
		if tx.Status == "linked" {
			return false
		}
	}
	return len(links) == 0 && count == r.Imported && balance == r.Ledger
}
