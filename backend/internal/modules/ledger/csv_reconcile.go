package ledger

import (
	"encoding/json"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"sky-ledger/internal/platform/db"
)

type manualCandidate struct {
	ID           int64
	AccountID    int64
	AccountName  string
	CategoryID   *int64
	CategoryName string
	Remark       string
	Source       string
	claimed      bool
}

type BillConflict struct {
	RowKey              string `json:"row_key"`
	OccurredOn          string `json:"occurred_on"`
	Type                string `json:"type"`
	AmountCents         int64  `json:"amount_cents"`
	Remark              string `json:"remark"`
	PayMethod           string `json:"pay_method"`
	AccountName         string `json:"account_name"`
	ExistingID          int64  `json:"existing_id"`
	ExistingRemark      string `json:"existing_remark"`
	ExistingAccountName string `json:"existing_account_name"`
	Score               int    `json:"score"`
	Reason              string `json:"reason"`
}

type AccountRouteStat struct {
	AccountID   int64  `json:"account_id"`
	AccountName string `json:"account_name"`
	Count       int    `json:"count"`
	AmountCents int64  `json:"amount_cents"`
}

type BillPreviewRow struct {
	RowKey       string `json:"row_key"`
	OccurredOn   string `json:"occurred_on"`
	Type         string `json:"type"`
	AmountCents  int64  `json:"amount_cents"`
	Remark       string `json:"remark"`
	PayMethod    string `json:"pay_method"`
	AccountName  string `json:"account_name"`
	CategoryID   *int64 `json:"category_id,omitempty"`
	CategoryName string `json:"category_name"`
}

func reconcileBucketKey(dateStr, txType string, amountCents int64) string {
	return dateStr + "|" + txType + "|" + strconv.FormatInt(amountCents, 10)
}

func loadManualBuckets(q db.Query) (map[string][]*manualCandidate, error) {
	rows, err := q.Query(`select t.id,t.occurred_on,t.type,t.amount_cents,t.account_id,a.name,t.category_id,coalesce(c.name,''),t.remark,t.external_source,t.tags
		from transactions t
		join accounts a on a.id=t.account_id
		left join categories c on c.id=t.category_id
		where not exists(select 1 from requests r where r.key='bill:reconciled:' || cast(t.id as text))
		order by t.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	buckets := map[string][]*manualCandidate{}
	for rows.Next() {
		var cand manualCandidate
		var dateStr, txType, tagsRaw string
		var amount int64
		if err = rows.Scan(&cand.ID, &dateStr, &txType, &amount, &cand.AccountID, &cand.AccountName, &cand.CategoryID, &cand.CategoryName, &cand.Remark, &cand.Source, &tagsRaw); err != nil {
			return nil, err
		}
		var tags []string
		_ = json.Unmarshal([]byte(tagsRaw), &tags)
		if cand.Source == "" && slices.Contains(tags, "微信账单") {
			cand.Source = "wechat"
		} else if cand.Source == "" && slices.Contains(tags, "支付宝账单") {
			cand.Source = "alipay"
		}
		key := reconcileBucketKey(dateStr, txType, amount)
		copyCand := cand
		buckets[key] = append(buckets[key], &copyCand)
	}
	return buckets, rows.Err()
}

func extractMatchTokens(s string) map[string]struct{} {
	tokens := map[string]struct{}{}
	var word []rune
	var cjk []rune
	flushWord := func() {
		if len(word) >= 2 {
			tokens[strings.ToLower(string(word))] = struct{}{}
		}
		word = word[:0]
	}
	flushCJK := func() {
		for i := 0; i+1 < len(cjk); i++ {
			tokens[string(cjk[i:i+2])] = struct{}{}
		}
		cjk = cjk[:0]
	}
	for _, r := range s {
		switch {
		case unicode.Is(unicode.Han, r):
			flushWord()
			cjk = append(cjk, r)
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			flushCJK()
			word = append(word, r)
		default:
			flushWord()
			flushCJK()
		}
	}
	flushWord()
	flushCJK()
	return tokens
}

func hasSharedToken(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	ta := extractMatchTokens(a)
	if len(ta) == 0 {
		return false
	}
	for tok := range extractMatchTokens(b) {
		if _, ok := ta[tok]; ok {
			return true
		}
	}
	return false
}

func matchManualCandidate(
	buckets map[string][]*manualCandidate,
	dateStr, txType string,
	amountCents, accountID int64,
	catID *int64,
	remark string,
	incomingSource string,
	claim bool,
) (*manualCandidate, int, string) {
	list := buckets[reconcileBucketKey(dateStr, txType, amountCents)]
	var best *manualCandidate
	bestScore := 0
	bestReason := ""
	for _, cand := range list {
		if cand.claimed {
			continue
		}
		if cand.Source != "" && cand.Source == incomingSource {
			continue
		}
		sharedToken := hasSharedToken(remark, cand.Remark+" "+cand.CategoryName)
		score := 65
		reasons := []string{"同日同额"}
		crossPlatform := cand.Source != "" && incomingSource != "" && cand.Source != incomingSource
		if crossPlatform {
			if cand.AccountID != accountID && !sharedToken {
				continue
			}
			reasons = append(reasons, "跨平台账单")
		}
		if accountID > 0 && accountID == cand.AccountID {
			score += 20
			reasons = append(reasons, "同账户")
		}
		if catID != nil && cand.CategoryID != nil && *catID == *cand.CategoryID {
			score += 10
			reasons = append(reasons, "同分类")
		}
		if sharedToken {
			score += 12
			reasons = append(reasons, "商户/备注吻合")
		}
		if score > 98 {
			score = 98
		}
		if score > bestScore {
			best = cand
			bestScore = score
			bestReason = strings.Join(reasons, " · ")
		}
	}
	if best == nil {
		return nil, 0, ""
	}
	if claim {
		best.claimed = true
	}
	return best, bestScore, bestReason
}

func recordDuplicateKeys(q db.Query, cand *manualCandidate, idempKey string) {
	if idempKey != "" {
		_, _ = q.Exec("insert into requests(key,response) values(?,?) on conflict (key) do nothing", idempKey, `{"dedup":"manual"}`)
	}
	if cand.Source == "" {
		_, _ = q.Exec("insert into requests(key,response) values(?,?) on conflict (key) do nothing", "bill:reconciled:"+strconv.FormatInt(cand.ID, 10), `{"dedup":"reconciled"}`)
	}
}

func addRouteStat(stats map[int64]*AccountRouteStat, id int64, name string, amountCents int64) {
	st := stats[id]
	if st == nil {
		st = &AccountRouteStat{AccountID: id, AccountName: name}
		stats[id] = st
	}
	st.Count++
	st.AmountCents += amountCents
}

func sortedRouteStats(stats map[int64]*AccountRouteStat) []AccountRouteStat {
	out := make([]AccountRouteStat, 0, len(stats))
	for _, st := range stats {
		out = append(out, *st)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].AccountID < out[j].AccountID
	})
	return out
}

func categoryName(cats []catChoice, id *int64) string {
	if id == nil {
		return ""
	}
	for _, cat := range cats {
		if cat.ID == *id {
			return cat.Name
		}
	}
	return ""
}

func applyCategoryOverride(cats []catChoice, txType string, current *int64, override int64) *int64 {
	for _, cat := range cats {
		if cat.ID == override && cat.Type == txType {
			id := cat.ID
			return &id
		}
	}
	return current
}

func billPreviewRow(rowKey, dateStr, txType string, amount int64, remark, payMethod, accountName string, cats []catChoice, catID *int64) BillPreviewRow {
	return BillPreviewRow{
		RowKey: rowKey, OccurredOn: dateStr, Type: txType, AmountCents: amount,
		Remark: remark, PayMethod: payMethod, AccountName: accountName,
		CategoryID: catID, CategoryName: categoryName(cats, catID),
	}
}
