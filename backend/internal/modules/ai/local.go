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

func Local(c *httpx.C, s string) (Draft, error) {
	typ := "expense"
	if has(s, "收入 收到 入账 到账 进账 工资 薪水 奖金 赚了 收款 退款 卖出") {
		typ = "income"
	}
	if has(s, "转账 转到 转入 转出 转给") {
		typ = "transfer"
	}
	date := c.Today()
	if strings.Contains(s, "前天") {
		date = c.Now.AddDate(0, 0, -2).Format(time.DateOnly)
	} else if strings.Contains(s, "昨天") {
		date = c.Now.AddDate(0, 0, -1).Format(time.DateOnly)
	}
	if v := dateRE.FindStringSubmatch(s); v != nil {
		year := v[1]
		if year == "" {
			year = c.Today()[:4]
		}
		m, _ := strconv.Atoi(v[2])
		d, _ := strconv.Atoi(v[3])
		if t, e := time.Parse(time.DateOnly, fmt.Sprintf("%s-%02d-%02d", year, m, d)); e == nil {
			date = t.Format(time.DateOnly)
		}
	}
	rest := dateRE.ReplaceAllString(s, "")
	a := amountRE.FindString(rest)
	if v := currencyRE.FindStringSubmatch(rest); v != nil {
		a = v[1] + v[2]
	}
	whole, frac, _ := strings.Cut(a, ".")
	n, e := strconv.ParseInt(whole+(frac + "00")[:2], 10, 64)
	if e != nil {
		n = 0
	}
	draft := Draft{Type: typ, AmountCents: n, OccurredOn: date, Remark: s, Confidence: 0.65}
	words := map[string]string{"餐饮": "吃 饭 早餐 午餐 晚餐 外卖 面条 火锅", "交通": "停车 地铁 公交 打车 加油 出租车", "购物": "买 淘宝 京东 超市", "饮品": "奶茶 咖啡", "居住": "房租 水电", "医疗": "药 医院", "工资": "薪水 奖金", "娱乐": "电影 游戏"}
	score := 0
	cats, e := db.Select[choice](c.Q, "select id,name from categories where type=? order by length(name) desc,id", typ)
	if e != nil {
		return draft, e
	}
	for _, r := range cats {
		name := r.Name
		v := 0
		if strings.Contains(s, name) {
			v = 3
		} else if has(s, words[name]) {
			v = 2
			if name == "购物" {
				v = 1
			}
		}
		if v > score {
			score = v
			draft.SuggestedCategoryID = &r.ID
			draft.SuggestedCategoryName = name
		}
	}
	acc, e := db.Select[choice](c.Q, "select id,name from accounts where is_archived=0 order by length(name) desc")
	if e != nil {
		return draft, e
	}
	for _, r := range acc {
		if strings.Contains(s, r.Name) {
			draft.SuggestedAccountID = &r.ID
			draft.SuggestedAccountName = r.Name
			break
		}
	}
	return draft, nil
}
