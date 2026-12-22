package analytics

import (
	"database/sql"
	"strings"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func init() { addAnalyticsRoutes(registerInsights) }

func registerInsights(a httpx.API) {
	a.WithLimit(4096).ReadOnly().Route("POST", "/analytics/insights/query", insightQuery)
	a.Route("GET", "/analytics/insights", monthlyInsights)
	a.Route("GET", "/analytics/cash-flow", forecastCash)
}

type insightFilter struct {
	Metric  string `json:"metric"`
	Keyword string `json:"keyword"`
	StartOn string `json:"start_on"`
	EndOn   string `json:"end_on"`
}

type insightTotals struct {
	Totals
	RefundCount  int64 `json:"refund_count"`
	BalanceCents int64 `json:"balance_cents"`
}

type insightDetail struct {
	ID          int64  `json:"id"`
	Type        string `json:"type"`
	AmountCents int64  `json:"amount_cents"`
	OccurredOn  string `json:"occurred_on"`
	Remark      string `json:"remark"`
	AccountName string `json:"account_name"`
	RefundOfID  *int64 `json:"refund_of_id"`
}

type insightTxn struct {
	insightDetail
	AccountID      int64       `db:"account_id"`
	Tags           ledger.Tags `db:"tags"`
	OriginalRemark string      `db:"original_remark"`
	OriginalCents  int64       `db:"original_cents"`
}

type insightAnswer struct {
	insightTotals
	Match       string          `json:"match"`
	AmountCents int64           `json:"amount_cents"`
	Items       []insightDetail `json:"items"`
}

func insightQuery(c *httpx.C) (any, error) {
	b, err := httpx.Bind[insightFilter](c)
	start, e1 := httpx.Date(b.StartOn, time.DateOnly)
	end, e2 := httpx.Date(b.EndOn, time.DateOnly)
	b.Keyword = strings.TrimSpace(b.Keyword)
	if err != nil || e1 != nil || e2 != nil || start.Year() < 1 || end.Before(start) || end.After(start.AddDate(0, 0, 365)) || b.EndOn > c.Today() ||
		!httpx.In(b.Metric, "income expense balance") || utf8.RuneCountInString(b.Keyword) > 64 {
		return nil, errs.Invalid()
	}
	// The question and filters stay out of URLs. ReadOnly POST needs its own
	// snapshot to keep split allocations in sync with their parent rows.
	opts := &sql.TxOptions{ReadOnly: true}
	if c.DB.Driver() == db.DriverPostgres {
		opts.Isolation = sql.LevelRepeatableRead
	}
	tx, err := c.DB.RO.BeginTx(c.Request.Context(), opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return answerInsight(tx, b)
}

// One row per posting. Refunds inherit the original description and tags for
// search, but retain their own date, account and posting ID.
func insightTransactions(q db.Query, start, end string) ([]insightTxn, error) {
	return db.Select[insightTxn](q, `select t.id,t.account_id,a.name account_name,t.occurred_on,t.refund_of_id,
	case when t.refund_of_id is null then t.type else 'expense' end type,
	case when t.refund_of_id is null then t.amount_cents else -t.amount_cents end amount_cents,
	coalesce(t.remark,'') remark,coalesce(o.remark,t.remark,'') original_remark,
	coalesce(o.amount_cents,t.amount_cents) original_cents,
	case when t.tags='[]' then coalesce(o.tags,t.tags) else t.tags end tags
	from transactions t join accounts a on a.id=t.account_id
	left join transactions o on o.id=t.refund_of_id
	where t.occurred_on between ? and ? and t.exclude_from_stats=0 and t.type in ('expense','income')
	order by t.occurred_on desc,t.id desc`, start, end)
}

func (t *insightTotals) add(row insightDetail) error {
	if row.RefundOfID != nil {
		t.RefundCount++
	} else {
		t.TxCount++
	}
	target := &t.ExpenseCents
	if row.Type == "income" {
		target = &t.IncomeCents
	}
	n, err := money.Add(*target, row.AmountCents)
	if err != nil {
		return err
	}
	*target = n
	t.BalanceCents, err = difference(t.IncomeCents, t.ExpenseCents)
	return err
}

func (row insightTxn) matchesKeyword(key string) bool {
	for _, s := range []string{row.Remark, row.OriginalRemark, row.AccountName} {
		if strings.Contains(strings.ToLower(s), key) {
			return true
		}
	}
	for _, s := range row.Tags {
		if strings.Contains(strings.ToLower(s), key) {
			return true
		}
	}
	return false
}

func answerInsight(q db.Query, b insightFilter) (insightAnswer, error) {
	out := insightAnswer{Items: []insightDetail{}, Match: "all"}
	key := strings.ToLower(b.Keyword)
	var shares map[int64]int64
	if key != "" {
		out.Match = "keyword"
		var category bool
		err := q.QueryRow("select exists(select 1 from categories where lower(name)=? and (type=? or ?='balance'))", key, b.Metric, b.Metric).Scan(&category)
		if err != nil {
			return out, err
		}
		if category || key == "未分类" {
			out.Match = "category"
			shares = make(map[int64]int64)
			rows, err := ledger.CategoryAllocations(q, b.StartOn, b.EndOn)
			if err != nil {
				return out, err
			}
			for _, r := range rows {
				if strings.EqualFold(r.CategoryName, key) {
					shares[r.TransactionID], err = money.Add(shares[r.TransactionID], r.AmountCents)
					if err != nil {
						return out, err
					}
				}
			}
		}
	}
	rows, err := insightTransactions(q, b.StartOn, b.EndOn)
	if err != nil {
		return out, err
	}
	for _, r := range rows {
		if b.Metric != "balance" && r.Type != b.Metric {
			continue
		}
		if shares != nil {
			if r.AmountCents = shares[r.ID]; r.AmountCents == 0 {
				continue
			}
		} else if key != "" && !r.matchesKeyword(key) {
			continue
		}
		if err = out.add(r.insightDetail); err != nil {
			return out, err
		}
		if len(out.Items) < 10 {
			out.Items = append(out.Items, r.insightDetail)
		}
	}
	out.AmountCents = out.BalanceCents
	if b.Metric == "income" {
		out.AmountCents = out.IncomeCents
	}
	if b.Metric == "expense" {
		out.AmountCents = out.ExpenseCents
	}
	return out, nil
}
