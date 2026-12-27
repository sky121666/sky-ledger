package ai

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

var dateRE = regexp.MustCompile(`(?:(\d{4})[-年/])?(\d{1,2})[月/-](\d{1,2})[日号]?`)
var currencyRE = regexp.MustCompile(`(?:[￥¥]\s*([0-9]+(?:\.[0-9]{1,2})?)|([0-9]+(?:\.[0-9]{1,2})?)\s*[元块])`)
var amountRE = regexp.MustCompile(`[0-9]+(?:\.[0-9]{1,2})?`)

func has(s, words string) bool {
	for _, v := range strings.Fields(words) {
		if strings.Contains(s, v) {
			return true
		}
	}
	return false
}

var localCategoryWords = map[string]string{
	"餐饮": "吃 饭 早饭 午饭 晚饭 早餐 午餐 晚餐 外卖 面条 火锅 麻辣烫",
	"交通": "停车 地铁 公交 打车 加油 出租车 滴滴 高铁",
	"购物": "买 淘宝 京东 超市 日用品",
	"饮品": "奶茶 咖啡 星巴克 瑞幸 喜茶 蜜雪",
	"居住": "房租 水电 物业 宽带",
	"医疗": "药 医院 挂号 体检",
	"工资": "薪水 奖金 发工资",
	"娱乐": "电影 游戏 演出",
}

func parseLocalDate(c *httpx.C, s string) (string, bool) {
	if strings.Contains(s, "前天") {
		return c.Now.AddDate(0, 0, -2).Format(time.DateOnly), true
	}
	if strings.Contains(s, "昨天") {
		return c.Now.AddDate(0, 0, -1).Format(time.DateOnly), true
	}
	if v := dateRE.FindStringSubmatch(s); v != nil {
		year := v[1]
		if year == "" {
			year = c.Today()[:4]
		}
		m, _ := strconv.Atoi(v[2])
		d, _ := strconv.Atoi(v[3])
		if t, e := time.Parse(time.DateOnly, fmt.Sprintf("%s-%02d-%02d", year, m, d)); e == nil {
			return t.Format(time.DateOnly), true
		}
	}
	return c.Today(), false
}

func parseLocalAmount(s string) int64 {
	rest := dateRE.ReplaceAllString(s, "")
	a := amountRE.FindString(rest)
	if v := currencyRE.FindStringSubmatch(rest); v != nil {
		a = v[1] + v[2]
	}
	whole, frac, _ := strings.Cut(a, ".")
	n, e := strconv.ParseInt(whole+(frac+"00")[:2], 10, 64)
	if e != nil {
		return 0
	}
	return n
}

func parseLocalType(s string) string {
	typ := "expense"
	if has(s, "收入 收到 入账 到账 进账 工资 薪水 奖金 赚了 收款 退款 卖出") {
		typ = "income"
	}
	if has(s, "转账 转到 转入 转出 转给") {
		typ = "transfer"
	}
	return typ
}

func matchLocalCategory(s, typ string, cats []catOption) (*int64, string) {
	if typ == "transfer" {
		return nil, ""
	}
	score := 0
	var matchedID *int64
	var matchedName string
	for i := range cats {
		r := &cats[i]
		if r.Type != typ {
			continue
		}
		v := 0
		if strings.Contains(s, r.Name) {
			v = 3
		} else if has(s, localCategoryWords[r.Name]) {
			v = 2
			if r.Name == "购物" {
				v = 1
			}
		}
		if v > score {
			score = v
			matchedID = &r.ID
			matchedName = r.Name
		}
	}
	return matchedID, matchedName
}

func matchAccountByType(s string, accs []accOption, accType string) (*int64, string, bool) {
	var typed []accOption
	for i := range accs {
		if accs[i].Type == accType {
			if strings.Contains(s, accs[i].Name) {
				return &accs[i].ID, accs[i].Name, true
			}
			typed = append(typed, accs[i])
		}
	}
	if len(typed) == 1 {
		return &typed[0].ID, typed[0].Name, true
	}
	return nil, "", len(typed) > 1
}

var specificSubWalletKeywords = []string{"余额宝", "零钱通", "小金库", "花呗", "信用购", "分付", "白条", "抖音月付", "美团月付"}

func matchLocalAccount(s string, accs []accOption) (*int64, string) {
	// 1. Specific sub-wallets & consumer credit instruments (余额宝/零钱通/花呗/分付/白条/月付) must never be conflated with 支付宝/微信零钱.
	for _, kw := range specificSubWalletKeywords {
		if !strings.Contains(s, kw) {
			continue
		}
		for i := range accs {
			if strings.Contains(accs[i].Name, kw) {
				return &accs[i].ID, accs[i].Name
			}
		}
		return nil, ""
	}
	// 2. Exact match on non-wallet accounts (credit / bank / cash) always wins over relay wallets.
	for i := range accs {
		if accs[i].Type != "wallet" && strings.Contains(s, accs[i].Name) {
			return &accs[i].ID, accs[i].Name
		}
	}
	// 3. Explicit underlying funding-source keywords outrank Alipay/WeChat relay channels.
	if has(s, "信用卡 贷记卡 刷卡") {
		if id, name, decided := matchAccountByType(s, accs, "credit"); decided {
			return id, name
		}
		return nil, ""
	}
	if has(s, "储蓄卡 借记卡 银行卡 工资卡") {
		if id, name, decided := matchAccountByType(s, accs, "bank"); decided {
			return id, name
		}
		return nil, ""
	}
	if has(s, "现金 现钞") {
		if id, name, decided := matchAccountByType(s, accs, "cash"); decided {
			return id, name
		}
	}
	// 4. Fall back to base wallet accounts (支付宝余额 / 微信零钱), excluding 余额宝 / 零钱通.
	for i := range accs {
		if strings.Contains(accs[i].Name, "余额宝") || strings.Contains(accs[i].Name, "零钱通") {
			continue
		}
		if strings.Contains(s, accs[i].Name) {
			return &accs[i].ID, accs[i].Name
		}
	}
	return nil, ""
}

type localCategoryRule struct {
	Pattern    string `db:"pattern"`
	Mode       string `db:"mode"`
	Type       string `db:"type"`
	CategoryID int64  `db:"category_id"`
}

func matchUserCategoryRules(q db.Query, s, typ string, cats []catOption) (*int64, string) {
	if typ == "transfer" || strings.TrimSpace(s) == "" {
		return nil, ""
	}
	rules, err := db.Select[localCategoryRule](q, "select pattern,mode,type,category_id from category_rules where enabled=1 and type=? order by priority desc,id asc", typ)
	if err != nil || len(rules) == 0 {
		return nil, ""
	}
	lower := strings.ToLower(strings.TrimSpace(s))
	catName := make(map[int64]string, len(cats))
	for _, cat := range cats {
		catName[cat.ID] = cat.Name
	}
	for _, r := range rules {
		pat := strings.ToLower(strings.TrimSpace(r.Pattern))
		if pat == "" {
			continue
		}
		matched := false
		switch r.Mode {
		case "exact":
			matched = lower == pat
		case "starts_with":
			matched = strings.HasPrefix(lower, pat)
		default:
			matched = strings.Contains(lower, pat)
		}
		if matched {
			if name, ok := catName[r.CategoryID]; ok {
				id := r.CategoryID
				return &id, name
			}
		}
	}
	return nil, ""
}

func Local(c *httpx.C, s string) (Draft, error) {
	typ := parseLocalType(s)
	date, _ := parseLocalDate(c, s)
	draft := Draft{Type: typ, AmountCents: parseLocalAmount(s), OccurredOn: date, Remark: s, Confidence: 0.65}
	cats, e := db.Select[catOption](c.Q, "select id,name,type from categories order by length(name) desc,id")
	if e != nil {
		return draft, e
	}
	if id, name := matchUserCategoryRules(c.Q, s, typ, cats); id != nil {
		draft.SuggestedCategoryID, draft.SuggestedCategoryName = id, name
		draft.Confidence = 0.85
	} else {
		draft.SuggestedCategoryID, draft.SuggestedCategoryName = matchLocalCategory(s, typ, cats)
	}
	acc, e := db.Select[accOption](c.Q, "select id,name,type from accounts where is_archived=0 order by length(name) desc")
	if e != nil {
		return draft, e
	}
	draft.SuggestedAccountID, draft.SuggestedAccountName = matchLocalAccount(s, acc)
	return draft, nil
}
