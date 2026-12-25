package ai

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var storeSuffixRE = regexp.MustCompile(`[(（][^()（）]{1,16}[)）]`)

var safeCategoryIcons = map[string]bool{
	"utensils": true, "car": true, "shopping-bag": true, "home": true,
	"stethoscope": true, "gamepad-2": true, "graduation-cap": true, "coffee": true,
	"briefcase": true, "gift": true, "trending-up": true, "paw-print": true,
	"package": true, "dumbbell": true, "zap": true, "plane": true,
	"smartphone": true, "book-open": true, "tv": true, "sparkles": true, "tag": true,
}

func sanitizeCategoryIcon(icon string) string {
	key := strings.TrimSpace(strings.ToLower(icon))
	if safeCategoryIcons[key] {
		return key
	}
	return "tag"
}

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

type localRuleHint struct {
	typ      string
	catName  string
	icon     string
	fallback string
	keywords []string
	reason   string
}

var localKnowledge = []localRuleHint{
	{typ: "expense", catName: "饮品", icon: "coffee", fallback: "餐饮", keywords: []string{"咖啡", "瑞幸", "星巴克", "霸王茶姬", "喜茶", "奈雪", "蜜雪", "茶百道", "一点点", "奶茶", "茶饮", "luckin", "starbucks"}, reason: "匹配咖啡茶饮关键词"},
	{typ: "expense", catName: "餐饮", icon: "utensils", keywords: []string{"美团外卖", "饿了么", "外卖", "餐厅", "饭店", "火锅", "烧烤", "面馆", "食堂", "早餐", "午餐", "晚餐", "快餐", "麦当劳", "肯德基", "汉堡", "寿司", "烤肉", "米线", "麻辣烫", "沙县", "黄焖鸡"}, reason: "匹配餐饮消费关键词"},
	{typ: "expense", catName: "宠物", icon: "paw-print", fallback: "购物", keywords: []string{"宠物", "猫粮", "狗粮", "猫砂", "铲屎", "宠医", "动物医院"}, reason: "匹配宠物相关关键词"},
	{typ: "expense", catName: "快递物流", icon: "package", fallback: "购物", keywords: []string{"顺丰", "中通", "圆通", "韵达", "申通", "极兔", "菜鸟", "邮政", "快递", "寄件", "同城跑腿", "闪送", "货拉拉"}, reason: "匹配快递物流关键词"},
	{typ: "expense", catName: "运动健身", icon: "dumbbell", fallback: "娱乐", keywords: []string{"健身", "瑜伽", "游泳", "私教", "羽毛球", "篮球", "keep", "跑步", "迪卡侬", "运动"}, reason: "匹配运动健身关键词"},
	{typ: "expense", catName: "生活缴费", icon: "zap", fallback: "居住", keywords: []string{"电费", "水费", "燃气", "煤气", "物业", "宽带", "话费", "充值", "中国移动", "中国联通", "中国电信", "国家电网", "供电"}, reason: "匹配水电通讯缴费关键词"},
	{typ: "expense", catName: "会员订阅", icon: "tv", fallback: "娱乐", keywords: []string{"会员", "订阅", "icloud", "apple", "netflix", "spotify", "youtube", "bilibili", "b站", "爱奇艺", "腾讯视频", "优酷", "网易云", "qq音乐", "百度网盘", "夸克", "chatgpt", "openai", "88vip", "plus"}, reason: "匹配会员订阅关键词"},
	{typ: "expense", catName: "旅行出行", icon: "plane", fallback: "交通", keywords: []string{"机票", "酒店", "民宿", "携程", "去哪儿", "飞猪", "同程", "12306", "高铁", "火车", "航班", "景区", "门票"}, reason: "匹配差旅出行关键词"},
	{typ: "expense", catName: "交通", icon: "car", keywords: []string{"滴滴", "打车", "高德", "曹操", "t3出行", "地铁", "公交", "停车", "加油", "中石化", "中石油", "高速", "etc", "骑行", "哈啰", "青桔"}, reason: "匹配交通出行关键词"},
	{typ: "expense", catName: "购物", icon: "shopping-bag", keywords: []string{"淘宝", "天猫", "京东", "拼多多", "抖音商城", "超市", "山姆", "盒马", "沃尔玛", "永辉", "胖东来", "便利店", "711", "全家", "罗森", "优衣库", "宜家", "无印", "名创"}, reason: "匹配商超网购关键词"},
	{typ: "expense", catName: "医疗", icon: "stethoscope", keywords: []string{"药房", "药店", "医院", "诊所", "体检", "牙科", "挂号", "医保", "门诊"}, reason: "匹配医疗健康关键词"},
	{typ: "expense", catName: "教育", icon: "graduation-cap", keywords: []string{"课程", "培训", "书店", "图书", "学费", "考试", "报名", "得到"}, reason: "匹配学习教育关键词"},
	{typ: "expense", catName: "娱乐", icon: "gamepad-2", keywords: []string{"电影", "影院", "淘票票", "猫眼", "steam", "游戏", "ktv", "密室", "剧本杀", "演出", "大麦"}, reason: "匹配娱乐消遣关键词"},
	{typ: "income", catName: "工资", icon: "briefcase", keywords: []string{"工资", "薪资", "薪水", "奖金", "年终奖", "发薪", "报销"}, reason: "匹配薪资报销关键词"},
	{typ: "income", catName: "投资", icon: "trending-up", keywords: []string{"分红", "股息", "理财", "基金", "赎回", "利息", "收益", "转账收益"}, reason: "匹配投资理财收益关键词"},
	{typ: "income", catName: "礼金", icon: "gift", keywords: []string{"红包", "礼金", "压岁钱", "奖金红包"}, reason: "匹配礼金红包关键词"},
}

func findCategoryByName(cats []catOption, typ, name string) (catOption, bool) {
	needle := strings.ToLower(strings.TrimSpace(name))
	for _, cat := range cats {
		if cat.Type == typ && strings.ToLower(strings.TrimSpace(cat.Name)) == needle {
			return cat, true
		}
	}
	return catOption{}, false
}

func suggestRulesLocally(clusters []ruleCluster, cats []catOption, allowCreateCategory bool) []ruleProposal {
	out := []ruleProposal{}
	seen := map[string]bool{}
	for _, cl := range clusters {
		sig := cl.Type + "|" + cl.Field + "|contains|" + strings.ToLower(cl.Pattern)
		if seen[sig] {
			continue
		}
		lower := strings.ToLower(cl.Pattern)
		for _, hint := range localKnowledge {
			if hint.typ != cl.Type {
				continue
			}
			matched := false
			for _, kw := range hint.keywords {
				if strings.Contains(lower, kw) {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
			p := ruleProposal{
				Pattern:                   cl.Pattern,
				Field:                     cl.Field,
				Mode:                      "contains",
				Type:                      cl.Type,
				Confidence:                0.82,
				Reason:                    hint.reason,
				MatchedUncategorizedCount: cl.UncategorizedCount,
				MatchedTotalCount:         cl.TotalCount,
				SampleRemarks:             cl.Samples,
			}
			if cat, ok := findCategoryByName(cats, cl.Type, hint.catName); ok {
				p.CategoryID = cat.ID
				p.CategoryName = cat.Name
			} else if allowCreateCategory {
				p.CategoryName = hint.catName
				p.NewCategory = &proposedCategory{Name: hint.catName, Icon: sanitizeCategoryIcon(hint.icon), Type: cl.Type}
			} else if hint.fallback != "" {
				if cat, ok := findCategoryByName(cats, cl.Type, hint.fallback); ok {
					p.CategoryID = cat.ID
					p.CategoryName = cat.Name
				} else {
					break
				}
			} else {
				break
			}
			seen[sig] = true
			out = append(out, p)
			break
		}
	}
	return out
}
