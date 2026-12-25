package ai

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var storeSuffixRE = regexp.MustCompile(`[(（][^()（）]{1,16}[)）]`)

type ruleTxRow struct {
	ID         int64  `db:"id"`
	Type       string `db:"type"`
	CategoryID *int64 `db:"category_id"`
	Remark     string `db:"remark"`
}

type existingRuleRow struct {
	Field   string `db:"field"`
	Mode    string `db:"mode"`
	Pattern string `db:"pattern"`
	Type    string `db:"type"`
	Enabled bool   `db:"enabled"`
}

type ruleCluster struct {
	Key                  string   `json:"cluster_key"`
	Pattern              string   `json:"pattern"`
	Type                 string   `json:"type"`
	Field                string   `json:"field"`
	UncategorizedCount   int      `json:"uncategorized_count"`
	TotalCount           int      `json:"total_count"`
	Samples              []string `json:"samples"`
	rawSamples           []string
	hasMerchantSeparator bool
}

func cleanMerchantText(raw string) (pattern string, hasSep bool) {
	merchant, _, joined := strings.Cut(strings.TrimSpace(raw), " · ")
	target := strings.TrimSpace(raw)
	if joined && strings.TrimSpace(merchant) != "" {
		target = strings.TrimSpace(merchant)
		hasSep = true
	}
	if stripped := strings.TrimSpace(storeSuffixRE.ReplaceAllString(target, " ")); stripped != "" {
		target = stripped
	}
	cleaned := strings.Trim(categoryPrivateText.ReplaceAllString(target, " "), " ·，,。!！?？:：-_/\t\n")
	// Collapse repeated whitespace
	parts := strings.Fields(cleaned)
	cleaned = strings.Join(parts, " ")
	if utf8.RuneCountInString(cleaned) > 24 {
		runes := []rune(cleaned)
		cleaned = strings.TrimSpace(string(runes[:24]))
	}
	return cleaned, hasSep
}

func ruleMatchesText(r existingRuleRow, typ, remark string) bool {
	if !r.Enabled || r.Type != typ {
		return false
	}
	merchant, desc, joined := strings.Cut(remark, " · ")
	if !joined {
		desc = remark
	}
	text := desc
	if r.Field == "merchant" {
		text = merchant
	}
	text = strings.ToLower(strings.TrimSpace(text))
	pattern := strings.ToLower(strings.TrimSpace(r.Pattern))
	if pattern == "" {
		return false
	}
	return text == pattern || (r.Mode == "contains" && strings.Contains(text, pattern))
}

func coveredByAnyRule(rules []existingRuleRow, typ, remark string) bool {
	for _, r := range rules {
		if ruleMatchesText(r, typ, remark) {
			return true
		}
	}
	return false
}

func buildRuleClusters(txs []ruleTxRow, rules []existingRuleRow) []ruleCluster {
	byKey := map[string]*ruleCluster{}
	order := []string{}
	for _, tx := range txs {
		if tx.Type != "expense" && tx.Type != "income" {
			continue
		}
		if coveredByAnyRule(rules, tx.Type, tx.Remark) {
			continue
		}
		pattern, hasSep := cleanMerchantText(tx.Remark)
		if pattern == "" || utf8.RuneCountInString(pattern) < 2 {
			continue
		}
		key := tx.Type + "|" + strings.ToLower(pattern)
		c, ok := byKey[key]
		if !ok {
			field := "description"
			if hasSep {
				field = "merchant"
			}
			c = &ruleCluster{
				Pattern: pattern, Type: tx.Type, Field: field,
				hasMerchantSeparator: hasSep,
			}
			byKey[key] = c
			order = append(order, key)
		} else if hasSep && c.Field != "merchant" {
			c.Field = "merchant"
			c.hasMerchantSeparator = true
		}
		c.TotalCount++
		if tx.CategoryID == nil {
			c.UncategorizedCount++
		}
		if len(c.rawSamples) < 3 {
			sanitized, _ := cleanMerchantText(tx.Remark)
			if sanitized == "" {
				sanitized = "无描述"
			}
			dup := false
			for _, s := range c.Samples {
				if s == sanitized {
					dup = true
					break
				}
			}
			if !dup {
				c.Samples = append(c.Samples, sanitized)
				c.rawSamples = append(c.rawSamples, tx.Remark)
			}
		}
	}
	var uncat, frequent []*ruleCluster
	for _, key := range order {
		c := byKey[key]
		if c.UncategorizedCount > 0 {
			uncat = append(uncat, c)
		} else if c.TotalCount >= 2 {
			frequent = append(frequent, c)
		}
	}
	// Simple sort by descending count
	sortClusters := func(list []*ruleCluster, useUncat bool) {
		for i := 0; i < len(list); i++ {
			for j := i + 1; j < len(list); j++ {
				li, lj := list[i].TotalCount, list[j].TotalCount
				if useUncat {
					li, lj = list[i].UncategorizedCount, list[j].UncategorizedCount
				}
				if lj > li || (lj == li && list[j].TotalCount > list[i].TotalCount) {
					list[i], list[j] = list[j], list[i]
				}
			}
		}
	}
	sortClusters(uncat, true)
	sortClusters(frequent, false)

	out := make([]ruleCluster, 0, 30)
	for _, c := range uncat {
		if len(out) >= 30 {
			break
		}
		out = append(out, *c)
	}
	if len(out) < 15 {
		for _, c := range frequent {
			if len(out) >= 30 {
				break
			}
			out = append(out, *c)
		}
	}
	for i := range out {
		out[i].Key = "c" + string(rune('0'+(i/10))) + string(rune('0'+(i%10)))
	}
	return out
}
