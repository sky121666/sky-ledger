package rules

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const maxRuleSelections = 100

type ruleMatch struct {
	ID           int64  `json:"id"`
	UpdatedAt    string `json:"updated_at"`
	OccurredOn   string `json:"occurred_on"`
	Type         string `json:"type"`
	AmountCents  int64  `json:"amount_cents"`
	AccountName  string `json:"account_name"`
	Remark       string `json:"remark"`
	RuleID       int64  `json:"rule_id"`
	Pattern      string `json:"pattern"`
	CategoryID   int64  `json:"category_id"`
	CategoryName string `json:"category_name"`
	Token        string `json:"preview_token"`
}

func rulePreviewToken(scope string, t model.Transaction) string {
	return model.Digest([]any{scope, t.ID, t.UpdatedAt, t.CreatedAt, t.OccurredOn, t.Type, t.AmountCents, t.AccountID, t.AccountName, t.Remark})
}

func previewCategoryRules(c *httpx.C) (any, error) {
	c.Header("Cache-Control", "private, no-store")
	const eligible = `select t.id,t.updated_at,t.created_at,t.occurred_on,t.type,t.amount_cents,t.account_id,a.name, t.remark
		from transactions t join accounts a on a.id=t.account_id
		where t.category_id is null and t.type in ('income','expense') and t.refund_of_id is null
		and t.remark<>'' and not exists(select 1 from transaction_splits s where s.transaction_id=t.id)`
	sql := eligible
	var args []any
	for _, filter := range []struct{ key, predicate string }{{"tx", " and t.id=?"}, {"before_id", " and t.id<?"}} {
		if raw, present := c.GetQuery(filter.key); present {
			n, err := httpx.Positive(raw)
			if err != nil {
				return nil, err
			}
			sql += filter.predicate
			args = append(args, n)
		}
	}
	rules, err := Load(c.Q)
	if err != nil {
		return nil, err
	}
	scope := model.Digest([]any{c.BookID, rules})
	out := struct {
		Items []ruleMatch `json:"items"`
		Next  int64       `json:"next_before_id"`
	}{Items: []ruleMatch{}}
	rows, err := c.Q.Query(sql+" order by t.id desc", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var t model.Transaction
		if err = rows.Scan(&t.ID, &t.UpdatedAt, &t.CreatedAt, &t.OccurredOn, &t.Type, &t.AmountCents, &t.AccountID, &t.AccountName, &t.Remark); err != nil {
			return nil, err
		}
		hit := rules.Match(t.Type, t.Remark)
		if hit == nil {
			continue
		}
		if len(out.Items) == maxRuleSelections {
			out.Next = out.Items[len(out.Items)-1].ID
			break
		}
		out.Items = append(out.Items, ruleMatch{
			ID: t.ID, UpdatedAt: t.UpdatedAt, OccurredOn: t.OccurredOn, Type: t.Type, AmountCents: t.AmountCents, AccountName: t.AccountName, Remark: t.Remark,
			RuleID: hit.ID, Pattern: hit.Pattern, CategoryID: hit.CategoryID, CategoryName: hit.CategoryName, Token: rulePreviewToken(scope, t),
		})
	}
	return out, rows.Err()
}

type ruleSelection struct {
	ID    int64  `json:"id"`
	Base  string `json:"base_updated_at"`
	Token string `json:"preview_token"`
}

func (h handler) applyCategoryRules(c *httpx.C) (any, error) {
	body, err := httpx.Bind[struct {
		Confirm bool            `json:"confirm"`
		Items   []ruleSelection `json:"items"`
	}](c)
	if err != nil {
		return nil, err
	}
	if !body.Confirm || len(body.Items) == 0 || len(body.Items) > maxRuleSelections {
		return nil, errs.BadRequest("请先预览并确认 1 至 100 笔交易")
	}
	ids := make([]int64, 0, len(body.Items))
	versions := map[int64]string{}
	tokens := map[int64]string{}
	for _, item := range body.Items {
		if item.ID <= 0 || item.Base == "" || len(item.Token) != 64 || versions[item.ID] != "" {
			return nil, errs.Invalid()
		}
		ids = append(ids, item.ID)
		versions[item.ID] = item.Base
		tokens[item.ID] = item.Token
	}
	// Do not permit a newly inserted higher-priority rule or a category
	// rename to invalidate the preview while this batch is being applied.
	if db.IsPostgres(c.Q) {
		if _, err = c.Q.Exec("lock table category_rules, categories in share mode nowait"); err != nil {
			return nil, ruleConflict()
		}
	}
	rules, err := Load(c.Q)
	if err != nil {
		return nil, err
	}
	scope := model.Digest([]any{c.BookID, rules})
	txs, hasConflicts, err := h.d.LockBatch(c.Q, ids, versions)
	if err != nil {
		return nil, err
	}
	if hasConflicts {
		return nil, ruleConflict()
	}
	for _, t := range txs {
		if t.CategoryID != nil || t.RefundOfID != nil || t.Type == "transfer" || tokens[t.ID] != rulePreviewToken(scope, t) {
			return nil, ruleConflict()
		}
		hit := rules.Match(t.Type, t.Remark)
		if hit == nil {
			return nil, ruleConflict()
		}
		var split bool
		if err = c.Q.QueryRow("select exists(select 1 from transaction_splits where transaction_id=?)", t.ID).Scan(&split); err != nil {
			return nil, err
		}
		if split {
			return nil, ruleConflict()
		}
		next := t.Input
		next.CategoryID = &hit.CategoryID
		// Follow the batch-edit category path: version and history hooks,
		// without balance movements, extra log rows or repeat deduplication.
		updated, err := h.d.Persist(c, t.ID, next, t.SuspectOfID, t.UpdatedAt)
		if err != nil {
			return nil, err
		}
		if _, err = c.Q.Exec("update account_logs set category_name=?,category_icon=? where transaction_id=?", updated.CategoryName, updated.CategoryIcon, t.ID); err != nil {
			return nil, err
		}
	}
	return gin.H{"updated": len(txs)}, nil
}
