package ledger

import (
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func init() {
	addLedgerCreateHook(assignRuleCategory)
	addFeatureRoutes(func(a httpx.API) {
		a.Route("GET", "/rules", func(c *httpx.C) (any, error) {
			return httpx.Items(loadCategoryRules(c.Q))
		})
		a.Writes("/rules", saveCategoryRule)
		a.Route("DELETE", "/rules/:id", removeCategoryRule)
		a.Route("GET", "/rules/preview", previewCategoryRules)
		a.Route("POST", "/rules/apply", applyCategoryRules)
	})
}

type ruleFields struct {
	Field      string `json:"field"`
	Mode       string `json:"mode"`
	Pattern    string `json:"pattern"`
	Type       string `json:"type"`
	CategoryID int64  `json:"category_id"`
	Priority   int    `json:"priority"`
}

type categoryRule struct {
	ruleFields
	ID           int64  `json:"id"`
	CategoryName string `json:"category_name"`
	Enabled      bool   `json:"enabled"`
	UpdatedAt    string `json:"updated_at"`
}

type categoryRules []categoryRule

const selectCategoryRules = `select r.*,c.name category_name from category_rules r join categories c on c.id=r.category_id `

func loadCategoryRules(q db.Query) (categoryRules, error) {
	return db.Select[categoryRule](q, selectCategoryRules+"order by r.priority desc,r.id")
}

func (r ruleFields) valid() bool {
	return httpx.In(r.Field, "merchant description") && httpx.In(r.Mode, "exact contains") &&
		httpx.In(r.Type, "income expense") && r.CategoryID > 0 && r.Priority >= 1 && r.Priority <= 9999 &&
		r.Pattern != "" && strings.TrimSpace(r.Pattern) == r.Pattern && utf8.RuneCountInString(r.Pattern) <= 120 &&
		!strings.ContainsRune(r.Pattern, 0)
}

// ValidateRulesBackup also checks disabled rules before accepting an archive.
func ValidateRulesBackup(q db.Query) error {
	var mismatch bool
	if err := q.QueryRow(`select exists(select 1 from category_rules r left join categories c on r.category_id=c.id
		where c.id is null or c.type<>r.type)`).Scan(&mismatch); err != nil {
		return err
	}
	if mismatch {
		return errs.Invalid()
	}
	rules, err := loadCategoryRules(q)
	if err != nil {
		return err
	}
	for _, rule := range rules {
		if !rule.valid() {
			return errs.Invalid()
		}
	}
	return nil
}

func ruleConflict() error {
	return errs.Conflict("规则或交易已变化，请刷新后重新核对")
}

func saveCategoryRule(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		ruleFields
		Enabled *bool  `json:"enabled"`
		Base    string `json:"base_updated_at"`
	}](c)
	if err != nil {
		return nil, err
	}
	b.Pattern = strings.TrimSpace(b.Pattern)
	if !b.valid() || b.Enabled == nil || (c.ID > 0) != (b.Base != "") {
		return nil, errs.Invalid()
	}
	var ok bool
	if err = c.Q.QueryRow("select exists(select 1 from categories where id=? and type=?)", b.CategoryID, b.Type).Scan(&ok); err != nil {
		return nil, err
	}
	if !ok {
		return nil, errs.BadRequest("请选择相同收支类型的分类")
	}
	args := []any{b.Field, b.Mode, b.Pattern, b.Type, b.CategoryID, b.Priority, *b.Enabled, nextUpdatedAt(b.Base, c.Stamp())}
	id := c.ID
	if id == 0 {
		id, err = db.Insert(c.Q, `insert into category_rules(field,mode,pattern,type,category_id,priority,enabled,updated_at)
			values(?,?,?,?,?,?,?,?)`, args...)
	} else {
		err = changeCategoryRule(c, `update category_rules set field=?,mode=?,pattern=?,type=?,category_id=?,priority=?,enabled=?,updated_at=?
			where id=? and updated_at=?`, append(args, id, b.Base)...)
	}
	if err != nil {
		return nil, err
	}
	return db.One[categoryRule](c.Q, selectCategoryRules+"where r.id=?", id)
}

func changeCategoryRule(c *httpx.C, stmt string, args ...any) error {
	res, err := c.Q.Exec(stmt, args...)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ruleConflict()
	}
	return nil
}

func removeCategoryRule(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		Base string `json:"base_updated_at"`
	}](c)
	if err != nil {
		return nil, err
	}
	if b.Base == "" {
		return nil, errs.Invalid()
	}
	if err = changeCategoryRule(c, "delete from category_rules where id=? and updated_at=?", c.ID, b.Base); err != nil {
		return nil, err
	}
	return httpx.OK()
}
