package bank

import (
	"fmt"
	"strings"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/money"
)

const bankMaxTransactions = 5000

func bankSum(v, n int64) (int64, error) {
	out, err := money.Add(v, n)
	if err != nil || out > bankMaxCents || out < -bankMaxCents {
		return 0, errs.BadRequest("对账金额超出安全范围")
	}
	return out, nil
}

// Replay dated postings including adjustments, reversals, repayments and both
// transfer legs. The live balance may already include later postings.
func (r *bankReport) balance(q db.Query, a accounts.Account) error {
	if a.IsArchived || accounts.Debt(a.Type) && r.Closing < 0 {
		return errs.BadRequest("账户已归档或期末欠款为负")
	}
	r.Name, r.Debt = a.Name, accounts.Debt(a.Type)
	r.Ledger = a.InitialBalanceCents
	rows, err := q.Query("select delta_cents from account_logs where account_id=? and occurred_on<=? order by occurred_on,id", a.ID, r.End)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var n int64
		if err = rows.Scan(&n); err != nil {
			return err
		}
		if r.Ledger, err = bankSum(r.Ledger, n); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if r.Before, err = bankSum(r.Ledger, 0); err != nil {
		return err
	}
	r.Difference, err = bankSum(r.Closing, -r.Ledger)
	return err
}

type bankClaim struct {
	Key    string `json:"row_key"`
	ID     int64  `json:"transaction_id"`
	Report int64  `json:"report_id"`
}

func (r *bankReport) load(q db.Query) error {
	a, err := accounts.Get(q, r.AccountID)
	if err != nil {
		return err
	}
	if err = r.balance(q, a); err != nil {
		return err
	}
	r.Transactions, err = db.Select[bankTx](q, `select t.id,t.occurred_on,t.amount_cents,t.remark,t.external_source as source,t.external_ref as reference,t.updated_at,
		case when t.type='income' or t.to_account_id=? then 'income' else 'expense' end as type,
		coalesce(l.report_id,0) as prior_report_id
		from transactions t left join bank_links l on l.transaction_id=t.id and l.account_id=? and l.released_at=''
		where (t.account_id=? or t.to_account_id=?) and t.occurred_on between ? and ? order by t.occurred_on,t.id limit ?`,
		a.ID, a.ID, a.ID, a.ID, r.Start, r.End, bankMaxTransactions+1)
	if err != nil {
		return err
	}
	if len(r.Transactions) > bankMaxTransactions {
		return errs.BadRequest("期间账本流水超过 5000 笔，请缩短期间")
	}
	for _, tx := range r.Transactions {
		if tx.Amount > bankMaxCents {
			return errs.BadRequest("流水金额超出安全范围")
		}
	}
	claims := map[string]bankClaim{}
	for start := 0; start < len(r.Lines); start += 400 {
		args := []any{a.ID}
		for _, ln := range r.Lines[start:min(start+400, len(r.Lines))] {
			args = append(args, ln.key)
		}
		query := "select row_key,transaction_id,report_id from bank_links where account_id=? and released_at='' and row_key in (?" + strings.Repeat(",?", len(args)-2) + ")"
		prev, e := db.Select[bankClaim](q, query, args...)
		if e != nil {
			return e
		}
		for _, c := range prev {
			claims[c.Key] = c
		}
	}
	r.match(claims)
	catRules, err := rules.Load(q)
	if err != nil {
		return err
	}
	for i := range r.Lines {
		ln := &r.Lines[i]
		if ln.Locked {
			continue
		}
		if hit := catRules.Match(ln.Type, ln.Remark); hit != nil {
			id := hit.CategoryID
			ln.CategoryID, ln.CategoryName = &id, hit.CategoryName
		}
	}
	return r.resolvePaymentAccounts(q)
}

func (e bankEntry) bucket() string {
	return model.ReconcileBucketKey(e.OccurredOn, e.Type, e.Amount)
}

func (e bankEntry) compatible(t bankTx) bool {
	if e.Amount != t.Amount || e.Type != t.Type || t.PriorID != 0 {
		return false
	}
	a, _ := time.Parse(time.DateOnly, e.OccurredOn)
	b, _ := time.Parse(time.DateOnly, t.OccurredOn)
	return a.Sub(b).Abs() <= 72*time.Hour
}

func (ln *bankLine) recommend(t *bankTx, reason string) {
	t.Status = "matched"
	ln.Status, ln.Recommendation, ln.Reason = "matched", t.ID, reason
}

func (r *bankReport) match(claims map[string]bankClaim) {
	byDate, byRef, byName := map[string][]*bankTx{}, map[string][]*bankTx{}, map[string][]*bankTx{}
	for i := range r.Transactions {
		t := &r.Transactions[i]
		if t.PriorID > 0 {
			t.Status = "previous"
			continue
		}
		t.Status = "extra"
		k := t.bucket()
		byDate[k] = append(byDate[k], t)
		if t.Reference != "" {
			byRef[t.Reference] = append(byRef[t.Reference], t)
		}
		key := k + "|" + strings.ToLower(t.Remark)
		byName[key] = append(byName[key], t)
	}
	for i := range r.Lines {
		ln := &r.Lines[i]
		if ln.Locked {
			continue
		}
		if claim, ok := claims[ln.key]; ok {
			ln.PriorID, ln.TransactionID = claim.Report, claim.ID
			ln.Locked, ln.Status = true, "duplicate"
			ln.Reason = fmt.Sprintf("已在对账 #%d 关联流水 #%d，禁止重复入账", claim.Report, claim.ID)
			continue
		}
		for _, t := range byRef[ln.Reference] {
			if t.Status == "extra" && ln.compatible(*t) {
				ln.recommend(t, "流水号、方向和金额一致，日期相差不超过 3 天")
				break
			}
		}
	}
	// Stronger evidence takes precedence across the entire file. A generic
	// same-day row cannot consume a later row's exact order or merchant match.
	for pass := range 3 {
		for i := range r.Lines {
			ln := &r.Lines[i]
			if ln.Status != "" {
				continue
			}
			k := ln.bucket()
			group := byDate[k]
			switch pass {
			case 0:
				if ln.Remark == "" {
					continue
				}
				for _, t := range byName[k+"|"+strings.ToLower(ln.Remark)] {
					if t.Status == "extra" {
						ln.recommend(t, "同日同方向同额，摘要一致")
						break
					}
				}
			case 1:
				if ln.Remark == "" || len(group) > 64 {
					continue
				}
				for _, t := range group {
					if t.Status == "extra" && model.RemarksRelated(ln.Remark, t.Remark) {
						ln.recommend(t, "同日同方向同额，商户或摘要相似")
						break
					}
				}
			case 2:
				for _, t := range group {
					if t.Status == "extra" && (ln.Remark == "" || t.Remark == "") {
						ln.recommend(t, "同日同方向同额，摘要不全，请核实")
						break
					}
				}
				if ln.Status != "" {
					continue
				}
				ln.Status, ln.Reason = "missing", "未找到匹配流水，请核实后补录或关联"
				if ln.similar {
					ln.Status, ln.Reason = "duplicate", "无单号且同日同额同摘要，若为另一笔消费可单独补录"
				} else if len(group) > 0 {
					ln.Reason = "有同日同额流水，但已分配或摘要不符，请逐笔核实"
				}
			}
		}
	}
	for i := range r.Transactions {
		t := &r.Transactions[i]
		if t.Status != "extra" {
			continue
		}
		group := byDate[t.bucket()]
		if len(group) > 64 {
			group = byName[t.bucket()+"|"+strings.ToLower(t.Remark)]
		}
		for _, other := range group {
			if other.Status == "matched" && (t.Remark == other.Remark || model.RemarksRelated(t.Remark, other.Remark)) {
				t.Status = "duplicate"
				break
			}
		}
	}
}
