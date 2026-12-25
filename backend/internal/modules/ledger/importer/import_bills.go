package importer

import (
	"fmt"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func (r *ImportBatchLine) billInput(source string, req importRequest) Input {
	tag := "微信账单"
	if source == "alipay" {
		tag = "支付宝账单"
	}
	return Input{Type: r.Type, AmountCents: r.AmountCents, AccountID: r.AccountID, CategoryID: r.CategoryID,
		Tags: Tags{tag}, OccurredOn: r.OccurredOn, Remark: r.Remark, ExternalSource: source, ExternalRef: r.OrderID,
		ForceDuplicate: r.prior.recoverable() || r.candidate != nil || req.SkipManualDuplicates != nil && !*req.SkipManualDuplicates}
}

func (p *importPlan) assignAccount(r *ImportBatchLine) {
	req := p.req
	r.AccountID, r.AccountMatch = req.DefaultAccountID, "default"
	if id, ok := req.AccountOverrides[r.RowKey]; ok {
		r.AccountID, r.AccountMatch = id, "manual"
	} else if req.AutoMatchAccount == nil || *req.AutoMatchAccount {
		r.AccountID, r.AccountMatch = resolveBillAccount(p.accounts, p.out.Source, r.PayMethod, req.DefaultAccountID)
	}
	a, ok := p.byID[r.AccountID]
	if !ok {
		r.AccountID, r.AccountMatch = 0, "ambiguous"
	} else if r.AccountMatch == "auto" {
		p.out.Matched++
	}
	r.AccountName = a.Name
}

func (p *importPlan) matchExisting(r *ImportBatchLine, buckets map[string][]*manualCandidate, force bool) {
	cand, score, reason := matchManualCandidate(buckets, r.OccurredOn, r.Type, r.AmountCents, r.AccountID, r.CategoryID, r.Remark, p.out.Source, !force)
	if cand == nil {
		return
	}
	r.candidate = cand
	p.out.Conflicts = append(p.out.Conflicts, BillConflict{
		RowKey: r.RowKey, OccurredOn: r.OccurredOn, Type: r.Type, AmountCents: r.AmountCents,
		Remark: r.Remark, PayMethod: r.PayMethod, AccountName: r.AccountName,
		ExistingID: cand.ID, ExistingRemark: cand.Remark, ExistingAccountName: cand.AccountName,
		Score: score, Reason: reason,
	})
	if force {
		r.Reason = "已选择保留"
	} else {
		r.Status, r.Reason = "duplicate", fmt.Sprintf("与流水 #%d 疑似重复，%s", cand.ID, reason)
	}
}

// Resolve order claims before manual matching, even when the row being
// restored comes after a row that can now use its old manual candidate.
func (p *importPlan) prepareOrders(q db.Query) (map[int64]string, error) {
	released := map[int64]string{}
	seen := map[string]bool{}
	restore := keySet(p.req.RestoreRowKeys)
	for i := range p.lines {
		r := &p.lines[i]
		if r.Status != "" {
			continue
		}
		if r.OrderID != "" && seen[r.OrderID] {
			r.Status, r.Reason = "existing", "文件内订单重复"
			continue
		}
		seen[r.OrderID] = true
		prior, err := lookupOrder(q, p.out.Source, r.OrderID)
		if err != nil {
			return nil, err
		}
		r.prior = prior
		r.OriginalBatchID = prior.BatchID
		if prior.LiveID > 0 {
			r.Status, r.Reason, r.TransactionID = "existing", "同一订单已入账", prior.LiveID
			continue
		}
		p.assignAccount(r)
		if prior.recoverable() && !restore[r.RowKey] {
			r.Status, r.Reason = "recoverable", "原流水已删除，可确认恢复"
			if prior.Dedup == "manual" {
				r.Reason = "原批次按疑似重复跳过，可确认恢复"
			}
			continue
		}
		if r.AccountID == 0 {
			r.Status, r.Reason = "account_required", "账户信息冲突或不可用，请指定账户"
			continue
		}

		if prior.ManualID > 0 {
			released[prior.ManualID] = reservation(orderKey(p.out.Source, r.OrderID), prior.BatchID)
		}
	}
	return released, nil
}

func (p *importPlan) routeBills(c *httpx.C) (any, error) {
	req := p.req
	if req.DefaultAccountID <= 0 {
		return nil, errs.Invalid()
	}
	released, err := p.prepareOrders(c.Q)
	if err != nil {
		return nil, err
	}
	var buckets map[string][]*manualCandidate
	if req.SkipManualDuplicates == nil || *req.SkipManualDuplicates {
		if buckets, err = loadManualBuckets(c.Q, released); err != nil {
			return nil, err
		}
	}
	forced := keySet(req.ForceRowKeys)
	catRules, err := rules.Load(c.Q)
	if err != nil {
		return nil, err
	}
	balances := map[int64]int64{}
	for _, a := range p.accounts {
		balances[a.ID] = a.Balance
	}
	for i := range p.lines {
		r := &p.lines[i]
		if r.Status != "" {
			continue
		}
		if r.prior.recoverable() {
			r.Reason = "已选择恢复"
		} else if buckets != nil {
			p.matchExisting(r, buckets, forced[r.RowKey])
			if r.Status == "duplicate" {
				continue
			}
		}
		// Keep the original heuristic category throughout candidate scoring.
		// Batch restores retain the original snapshot, including its category.
		if hit := catRules.MatchFields(r.Type, r.merchant, r.description); hit != nil {
			r.CategoryID, r.CategoryName = &hit.CategoryID, hit.CategoryName
		}
		if id, ok := req.CategoryOverrides[r.RowKey]; ok {
			r.CategoryID = applyCategoryOverride(p.cats, r.Type, r.CategoryID, id)
			r.CategoryName = categoryName(p.cats, r.CategoryID)
		}
		// Apply the same debt and checked arithmetic rules as accounts.Post without
		// writing transactions, notifications or PostgreSQL sequences in a dry run.
		delta := r.AmountCents
		debt := accounts.Debt(p.byID[r.AccountID].Type)
		if (r.Type == "expense") != debt {
			delta = -delta
		}
		next, err := money.Add(balances[r.AccountID], delta)
		if err != nil || debt && next < 0 {
			if !req.DryRun && r.prior.recoverable() {
				return nil, errs.Conflict("当前账户余额不支持恢复，请指定其他账户后重新预检")
			}
			r.Status, r.Reason = "invalid", "金额超出范围或负债余额将为负"
			continue
		}
		balances[r.AccountID] = next
		r.Status = "ready"
	}
	return p.finish(c)
}
