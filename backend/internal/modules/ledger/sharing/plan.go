package sharing

import (
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type sharePart struct {
	Name   string `json:"name"`
	Amount int64  `json:"amount_cents"`
}

type shareMember struct {
	sharePart
	Received  int64 `json:"received_cents"`
	Remaining int64 `json:"remaining_cents"`
}

type shareReceipt struct {
	RefundID    int64  `json:"refund_id"`
	Name        string `json:"name"`
	Amount      int64  `json:"amount_cents"`
	AccountID   int64  `json:"account_id"`
	AccountName string `json:"account_name"`
	OccurredOn  string `json:"occurred_on"`
	ClientKey   string `json:"-" db:"client_key"`
}

type shareTotals struct {
	Mode      string `json:"mode"`
	Expected  int64  `json:"expected_cents"`
	Received  int64  `json:"received_cents"`
	Remaining int64  `json:"remaining_cents"`
}

type sharePlan struct {
	ID int64 `json:"-" db:"id"`
	shareTotals
	Participants []shareMember  `json:"participants"`
	Receipts     []shareReceipt `json:"receipts"`
}

type shareDetail struct {
	Transaction   model.Transaction `json:"transaction"`
	OtherRefunded int64             `json:"other_refunded_cents"`
	Basis         int64             `json:"basis_cents"`
	Self          int64             `json:"self_cents"`
	Plan          *sharePlan        `json:"plan"`
}

type shareRow struct {
	ID            int64  `json:"id"`
	SyncUID       string `json:"sync_uid,omitempty"`
	TransactionID int64  `json:"transaction_id"`
	Mode          string `json:"mode"`
	Basis         int64  `json:"basis_cents"`
	Expected      int64  `json:"expected_cents"`
	Parts         string `json:"participants_json"`
}

func allocateShares(mode string, basis int64, parts []sharePart, stored bool) (int64, error) {
	if !httpx.In(mode, "reimbursement advance equal custom") || basis <= 0 || len(parts) < 1 || len(parts) > 99 {
		return 0, errs.BadRequest("请选择分摊方式并填写 1 至 99 位收款对象，检查是否还有可分摊金额")
	}
	seen := map[string]bool{}
	left, count := basis, int64(len(parts)+1)
	for i, p := range parts {
		key := strings.ToLower(p.Name)
		if seen[key] || key == "" || key == "本人" || strings.TrimSpace(key) != key || utf8.RuneCountInString(p.Name) > 40 || strings.IndexFunc(p.Name, unicode.IsControl) >= 0 {
			return 0, errs.BadRequest("对象名称需为 1 至 40 字，不能重复或填写本人")
		}
		seen[key] = true
		if mode == "equal" {
			// The payer occupies position zero. Assign each residual cent once.
			n := basis / count
			if int64(i+1) < basis%count {
				n++
			}
			if (!stored && p.Amount != 0) || (stored && p.Amount != n) {
				return 0, errs.BadRequest("均分由系统计算，请勿指定金额")
			}
			parts[i].Amount = n
		}
		n := parts[i].Amount
		if n <= 0 || n > left {
			return 0, errs.BadRequest("每人至少 1 分，合计不能超过扣除退款后的支出")
		}
		left -= n
	}
	return basis - left, nil
}

func (p *sharePlan) member(name string) *shareMember {
	for i := range p.Participants {
		if p.Participants[i].Name == name {
			return &p.Participants[i]
		}
	}
	return nil
}

// Recompute progress from posted refunds. There is no independent paid balance.
func (r shareRow) progress(receipts []shareReceipt) (*sharePlan, error) {
	var parts []sharePart
	if json.Unmarshal([]byte(r.Parts), &parts) != nil {
		return nil, errs.Invalid()
	}
	total, err := allocateShares(r.Mode, r.Basis, parts, true)
	canonical, _ := json.Marshal(parts)
	if err != nil || total != r.Expected || string(canonical) != r.Parts {
		return nil, errs.Invalid()
	}
	p := &sharePlan{ID: r.ID, shareTotals: shareTotals{Mode: r.Mode, Expected: total, Remaining: total}, Receipts: receipts}
	for _, part := range parts {
		p.Participants = append(p.Participants, shareMember{sharePart: part, Remaining: part.Amount})
	}
	for _, rc := range receipts {
		m := p.member(rc.Name)
		if m == nil || rc.Amount <= 0 || rc.Amount > m.Remaining {
			return nil, errs.BadRequest("已收款对象不能移除，计划金额不能少于已收金额，请先撤销对应回款")
		}
		m.Remaining -= rc.Amount
		m.Received += rc.Amount
		p.Remaining -= rc.Amount
		p.Received += rc.Amount
	}
	return p, nil
}
