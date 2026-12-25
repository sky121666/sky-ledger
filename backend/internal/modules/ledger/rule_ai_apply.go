package ledger

import (
	"database/sql"
	"slices"
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func init() {
	addFeatureRoutes(func(a httpx.API) {
		a.Route("POST", "/rules/ai-apply", applyAIRules)
	})
}

var aiSafeIcons = map[string]bool{
	"utensils": true, "car": true, "shopping-bag": true, "home": true,
	"stethoscope": true, "gamepad-2": true, "graduation-cap": true, "coffee": true,
	"briefcase": true, "gift": true, "trending-up": true, "paw-print": true,
	"package": true, "dumbbell": true, "zap": true, "plane": true,
	"smartphone": true, "book-open": true, "tv": true, "sparkles": true, "tag": true,
}

type aiNewCategory struct {
	Name string `json:"name"`
	Icon string `json:"icon"`
}

type aiRuleApplyItem struct {
	Pattern     string         `json:"pattern"`
	Field       string         `json:"field"`
	Mode        string         `json:"mode"`
	Type        string         `json:"type"`
	CategoryID  int64          `json:"category_id"`
	NewCategory *aiNewCategory `json:"new_category"`
	Priority    int            `json:"priority"`
}

type aiRuleApplyRequest struct {
	CreateCategories     bool              `json:"create_categories"`
	CreateRules          bool              `json:"create_rules"`
	ApplyToUncategorized bool              `json:"apply_to_uncategorized"`
	Items                []aiRuleApplyItem `json:"items"`
}

func resolveAICategory(q db.Query, item aiRuleApplyItem, allowCreate bool) (id int64, name string, created bool, err error) {
	if item.CategoryID > 0 {
		err = q.QueryRow("select id,name from categories where id=? and type=?", item.CategoryID, item.Type).Scan(&id, &name)
		if err != nil {
			return 0, "", false, errs.BadRequest("所选分类不存在或类型不符")
		}
		return id, name, false, nil
	}
	if item.NewCategory == nil {
		return 0, "", false, errs.Invalid()
	}
	catName := strings.TrimSpace(item.NewCategory.Name)
	if catName == "" || utf8.RuneCountInString(catName) > 24 || strings.ContainsRune(catName, 0) {
		return 0, "", false, errs.Invalid()
	}
	err = q.QueryRow("select id,name from categories where type=? and lower(name)=lower(?) limit 1", item.Type, catName).Scan(&id, &name)
	if err == nil {
		return id, name, false, nil
	}
	if err != sql.ErrNoRows {
		return 0, "", false, err
	}
	if !allowCreate {
		return 0, "", false, errs.BadRequest("未开启自动创建分类")
	}
	icon := strings.TrimSpace(strings.ToLower(item.NewCategory.Icon))
	if !aiSafeIcons[icon] {
		icon = "tag"
	}
	var maxSort int
	_ = q.QueryRow("select coalesce(max(sort_order),0) from categories").Scan(&maxSort)
	id, err = db.Insert(q, "insert into categories(name,type,icon,sort_order,is_default) values(?,?,?,?,0)", catName, item.Type, icon, maxSort+1)
	if err != nil {
		return 0, "", false, err
	}
	return id, catName, true, nil
}

func applyAIRules(c *httpx.C) (any, error) {
	body, err := httpx.Bind[aiRuleApplyRequest](c)
	if err != nil || len(body.Items) == 0 || len(body.Items) > 30 {
		return nil, errs.Invalid()
	}
	for i := range body.Items {
		it := &body.Items[i]
		it.Pattern = strings.TrimSpace(it.Pattern)
		if it.Priority == 0 {
			it.Priority = 100
		}
		rf := ruleFields{Field: it.Field, Mode: it.Mode, Pattern: it.Pattern, Type: it.Type, CategoryID: 1, Priority: it.Priority}
		if !rf.valid() {
			return nil, errs.Invalid()
		}
		if it.CategoryID <= 0 && it.NewCategory == nil {
			return nil, errs.Invalid()
		}
	}

	// Serialize category/rule mutations on PostgreSQL before reading existing
	// rules or inserting new categories/rules.
	if db.IsPostgres(c.Q) {
		if _, err = c.Q.Exec("lock table category_rules, categories in share row exclusive mode nowait"); err != nil {
			return nil, ruleConflict()
		}
	}

	existing, err := loadCategoryRules(c.Q)
	if err != nil {
		return nil, err
	}
	existingKeys := map[string]bool{}
	for _, r := range existing {
		existingKeys[r.Type+"|"+r.Field+"|"+r.Mode+"|"+strings.ToLower(r.Pattern)] = true
	}

	createdCats, createdRules := 0, 0
	tempRules := make(categoryRules, 0, len(body.Items))
	stamp := c.Stamp()
	for _, it := range body.Items {
		catID, catName, created, err := resolveAICategory(c.Q, it, body.CreateCategories)
		if err != nil {
			return nil, err
		}
		if created {
			createdCats++
		}
		rf := ruleFields{
			Field: it.Field, Mode: it.Mode, Pattern: it.Pattern,
			Type: it.Type, CategoryID: catID, Priority: it.Priority,
		}
		tempRules = append(tempRules, categoryRule{ruleFields: rf, CategoryName: catName, Enabled: true})
		if body.CreateRules {
			sig := it.Type + "|" + it.Field + "|" + it.Mode + "|" + strings.ToLower(it.Pattern)
			if !existingKeys[sig] {
				if _, err = db.Insert(c.Q, `insert into category_rules(field,mode,pattern,type,category_id,priority,enabled,updated_at)
					values(?,?,?,?,?,?,?,?)`, rf.Field, rf.Mode, rf.Pattern, rf.Type, rf.CategoryID, rf.Priority, true, stamp); err != nil {
					return nil, err
				}
				existingKeys[sig] = true
				createdRules++
			}
		}
	}

	classified := 0
	if body.ApplyToUncategorized {
		slices.SortStableFunc(tempRules, func(a, b categoryRule) int {
			return b.Priority - a.Priority
		})
		activeRules := tempRules
		candidates, err := db.Select[struct {
			ID     int64  `db:"id"`
			Type   string `db:"type"`
			Remark string `db:"remark"`
		}](c.Q, `select t.id,t.type,t.remark from transactions t
			where t.category_id is null and t.type in ('income','expense')
			and t.refund_of_id is null and t.remark<>''
			and not exists(select 1 from transaction_splits s where s.transaction_id=t.id)
			order by t.id desc limit 500`)
		if err != nil {
			return nil, err
		}
		matchedIDs := make([]int64, 0, len(candidates))
		for _, cand := range candidates {
			if activeRules.match(cand.Type, cand.Remark) != nil {
				matchedIDs = append(matchedIDs, cand.ID)
			}
		}
		// Lock matched transaction rows in ascending ID order to prevent PG deadlocks
		// and re-verify eligibility under the row lock before persisting.
		slices.Sort(matchedIDs)
		for _, id := range matchedIDs {
			t, err := getForUpdate(c.Q, id)
			if missingTransaction(err) {
				continue
			}
			if err != nil {
				return nil, err
			}
			if t.CategoryID != nil || t.RefundOfID != nil || t.Type == "transfer" || t.Remark == "" {
				continue
			}
			var split bool
			if err = c.Q.QueryRow("select exists(select 1 from transaction_splits where transaction_id=?)", t.ID).Scan(&split); err != nil {
				return nil, err
			}
			if split {
				continue
			}
			hit := activeRules.match(t.Type, t.Remark)
			if hit == nil {
				continue
			}
			next := t.Input
			catID := hit.CategoryID
			next.CategoryID = &catID
			updated, err := persist(c, t.ID, next, t.SuspectOfID, t.UpdatedAt)
			if err != nil {
				return nil, err
			}
			if _, err = c.Q.Exec("update account_logs set category_name=?,category_icon=? where transaction_id=?", updated.CategoryName, updated.CategoryIcon, t.ID); err != nil {
				return nil, err
			}
			classified++
		}
	}
	return gin.H{
		"created_categories":      createdCats,
		"created_rules":           createdRules,
		"classified_transactions": classified,
	}, nil
}
