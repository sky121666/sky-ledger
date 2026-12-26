package ai

import (
	"encoding/json"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

const maxMultiQuickDrafts = 20

var multiSplitRE = regexp.MustCompile(`[，,、；;\n]+`)
var leadingConjRE = regexp.MustCompile(`^(?:还有|另外|以及|然后|并且|再|和)\s*`)

func LocalMulti(c *httpx.C, s string) ([]Draft, error) {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return nil, nil
	}
	rawParts := multiSplitRE.Split(trimmed, -1)
	if len(rawParts) < 2 {
		return nil, nil
	}
	cats, err := db.Select[catOption](c.Q, "select id,name,type from categories order by length(name) desc,id")
	if err != nil {
		return nil, err
	}
	accs, err := db.Select[accOption](c.Q, "select id,name,type from accounts where is_archived=0 order by length(name) desc")
	if err != nil {
		return nil, err
	}
	sharedDate, _ := parseLocalDate(c, trimmed)
	sharedAccID, sharedAccName := matchLocalAccount(trimmed, accs)

	type partItem struct {
		text   string
		amount int64
	}
	items := make([]partItem, 0, len(rawParts))
	for _, raw := range rawParts {
		seg := strings.TrimSpace(leadingConjRE.ReplaceAllString(strings.TrimSpace(raw), ""))
		if seg == "" {
			continue
		}
		amt := parseLocalAmount(seg)
		if amt <= 0 {
			if d, ok := parseLocalDate(c, seg); ok {
				sharedDate = d
			}
			if id, name := matchLocalAccount(seg, accs); id != nil {
				sharedAccID, sharedAccName = id, name
			}
			continue
		}
		items = append(items, partItem{text: seg, amount: amt})
		if len(items) >= maxMultiQuickDrafts {
			break
		}
	}
	if len(items) < 2 {
		return nil, nil
	}
	drafts := make([]Draft, 0, len(items))
	for _, it := range items {
		typ := parseLocalType(it.text)
		date, hasDate := parseLocalDate(c, it.text)
		if !hasDate {
			date = sharedDate
		}
		catID, catName := matchLocalCategory(it.text, typ, cats)
		accID, accName := matchLocalAccount(it.text, accs)
		if accID == nil && sharedAccID != nil {
			accID, accName = sharedAccID, sharedAccName
		}
		drafts = append(drafts, Draft{
			Type:                  typ,
			AmountCents:           it.amount,
			OccurredOn:            date,
			Remark:                it.text,
			SuggestedCategoryID:   catID,
			SuggestedCategoryName: catName,
			SuggestedAccountID:    accID,
			SuggestedAccountName:  accName,
			Confidence:            0.65,
		})
	}
	return drafts, nil
}

type aiDraftPayload struct {
	Type         string          `json:"type"`
	Amount       int64           `json:"amount_cents"`
	AmountYuan   json.RawMessage `json:"amount_yuan"`
	Date         string          `json:"occurred_on"`
	Remark       string          `json:"remark"`
	CategoryID   *int64          `json:"category_id"`
	CategoryName string          `json:"category_name"`
	AccountID    *int64          `json:"account_id"`
	AccountName  string          `json:"account_name"`
	Tags         []string        `json:"tags"`
}

func buildAIDraftItem(v aiDraftPayload, base *Draft, cats []catOption, accs []accOption, today string, hasImage bool) (Draft, bool) {
	if !httpx.In(v.Type, "expense income transfer") {
		return Draft{}, false
	}
	amount := v.Amount
	if amount <= 0 {
		var ok bool
		amount, ok = parseYuanToCents(v.AmountYuan)
		if !ok {
			return Draft{}, false
		}
	}
	date := v.Date
	if _, err := time.Parse(time.DateOnly, date); err != nil {
		if !hasImage && base == nil {
			date = today
		} else if !hasImage {
			return Draft{}, false
		} else {
			date = today
		}
	}
	var out Draft
	if base != nil {
		out = *base
	}
	var eligible []choice
	for _, cat := range cats {
		if cat.Type == v.Type && v.Type != "transfer" {
			eligible = append(eligible, choice{ID: cat.ID, Name: cat.Name})
		}
	}
	if id, name := matchOption(eligible, v.CategoryID, v.CategoryName); id != nil || base == nil || v.Type != out.Type || v.Type == "transfer" {
		out.SuggestedCategoryID, out.SuggestedCategoryName = id, name
	}
	if id, name := matchAccountOption(accs, v.AccountID, v.AccountName); id != nil {
		out.SuggestedAccountID, out.SuggestedAccountName = id, name
	}
	out.SuggestedTags = nil
	seen := map[string]bool{}
	for _, tag := range v.Tags {
		tag = strings.TrimSpace(tag)
		if tag == "" || seen[tag] || utf8.RuneCountInString(tag) > 24 {
			continue
		}
		seen[tag] = true
		out.SuggestedTags = append(out.SuggestedTags, tag)
		if len(out.SuggestedTags) == 3 {
			break
		}
	}
	out.Type, out.AmountCents, out.OccurredOn = v.Type, amount, date
	if s := strings.TrimSpace(v.Remark); s != "" {
		out.Remark = s
	}
	out.Confidence = 0.9
	return out, true
}

func applyAIDrafts(raw string, base Draft, cats []catOption, accs []accOption, today string, hasImage bool) ([]Draft, bool) {
	cleaned := cleanJSONResponse(raw)
	if strings.HasPrefix(cleaned, "[") {
		var items []aiDraftPayload
		if json.Unmarshal([]byte(cleaned), &items) != nil || len(items) == 0 {
			return nil, false
		}
		return parseAIItemList(items, cats, accs, today, hasImage)
	}
	var wrap struct {
		Drafts []aiDraftPayload `json:"drafts"`
	}
	if json.Unmarshal([]byte(cleaned), &wrap) == nil && len(wrap.Drafts) > 0 {
		return parseAIItemList(wrap.Drafts, cats, accs, today, hasImage)
	}
	single := base
	if !applyAIDraft(cleaned, &single, cats, accs, today, hasImage) {
		return nil, false
	}
	return []Draft{single}, true
}

func parseAIItemList(items []aiDraftPayload, cats []catOption, accs []accOption, today string, hasImage bool) ([]Draft, bool) {
	out := make([]Draft, 0, len(items))
	for _, item := range items {
		d, ok := buildAIDraftItem(item, nil, cats, accs, today, hasImage)
		if !ok {
			continue
		}
		out = append(out, d)
		if len(out) >= maxMultiQuickDrafts {
			break
		}
	}
	if len(out) == 0 {
		return nil, false
	}
	return out, true
}
