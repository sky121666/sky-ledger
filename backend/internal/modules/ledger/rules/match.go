package rules

import (
	"strings"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/httpx"
)

func (rules Rules) Match(typ, remark string) *Rule {
	// Older bills store just the joined display remark. A free-form quick
	// entry with no separator can denote either a shop or a description.
	merchant, description, joined := strings.Cut(remark, " · ")
	if !joined {
		description = remark
	}
	return rules.MatchFields(typ, merchant, description)
}

func (rules Rules) MatchFields(typ, merchant, description string) *Rule {
	merchant = strings.ToLower(strings.TrimSpace(merchant))
	description = strings.ToLower(strings.TrimSpace(description))
	for i := range rules {
		r := &rules[i]
		if !r.Enabled || r.Type != typ {
			continue
		}
		text := description
		if r.Field == "merchant" {
			text = merchant
		}
		pattern := strings.ToLower(r.Pattern)
		if text == pattern || (r.Mode == "contains" && strings.Contains(text, pattern)) {
			return r
		}
	}
	return nil
}

const categoryRuleCache = "ledger.categoryRules"

// DisableForRequest prevents automatic category matching for the remainder of this request.
func DisableForRequest(c *httpx.C) {
	if c.Context != nil {
		c.Set(categoryRuleCache, Rules{})
	}
}

func AssignCategory(c *httpx.C, b *model.Input) error {
	if b.Type == "transfer" || b.RefundOfID != nil || b.CategoryID != nil && !b.UseCategoryRules || strings.TrimSpace(b.Remark) == "" {
		return nil
	}
	// Scope this cache to one request (sync batch / CSV), never to a user
	// or process. A replay returns before this hook, even after rule edits.
	var rules Rules
	if c.Context != nil {
		value, _ := c.Get(categoryRuleCache)
		rules, _ = value.(Rules)
	}
	if rules == nil {
		var err error
		rules, err = Load(c.Q)
		if err != nil {
			return err
		}
		if c.Context != nil {
			c.Set(categoryRuleCache, rules)
		}
	}
	if hit := rules.Match(b.Type, b.Remark); hit != nil {
		id := hit.CategoryID
		b.CategoryID = &id
	}
	return nil
}
