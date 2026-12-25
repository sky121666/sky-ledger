package importer

import (
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type catChoice struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

func cleanCell(s string) string {
	return strings.TrimSpace(strings.Trim(strings.TrimSpace(s), "\t\""))
}

func headerIndexMap(row []string) map[string]int {
	m := map[string]int{}
	for i, cell := range row {
		k := cleanCell(strings.TrimPrefix(cell, "\ufeff"))
		if k != "" {
			if _, exists := m[k]; !exists {
				m[k] = i
			}
		}
	}
	return m
}

func detectBillSource(rows [][]string) (string, int) {
	limit := min(len(rows), 40)
	for i := range limit {
		cols := headerIndexMap(rows[i])
		_, hasDir := cols["收/支"]
		_, hasTime := cols["交易时间"]
		_, hasCreate := cols["交易创建时间"]
		_, hasWxAmt := cols["金额(元)"]
		_, hasWxStatus := cols["当前状态"]
		_, hasAliStatus := cols["交易状态"]
		if hasTime && hasDir && hasWxAmt && hasWxStatus {
			return "wechat", i
		}
		if hasDir && hasAliStatus && (hasTime || hasCreate) {
			return "alipay", i
		}
	}
	return "", -1
}

// parseYuanCents converts currency strings like "¥1,234.56" or "28.5" to positive integer cents without float64.
func parseYuanCents(raw string) (int64, error) {
	s := cleanCell(raw)
	s = strings.NewReplacer("¥", "", "￥", "", ",", "", " ", "", "\t", "").Replace(s)
	s = strings.TrimPrefix(s, "+")
	s = strings.TrimPrefix(s, "-")
	if s == "" {
		return 0, errs.Invalid()
	}
	whole, frac, hasDot := strings.Cut(s, ".")
	if whole == "" {
		whole = "0"
	}
	for _, r := range whole + frac {
		if r < '0' || r > '9' {
			return 0, errs.Invalid()
		}
	}
	if hasDot && len(frac) > 2 {
		frac = frac[:2]
	}
	for len(frac) < 2 {
		frac += "0"
	}
	w, err := strconv.ParseInt(whole, 10, 64)
	f, err2 := strconv.ParseInt(frac, 10, 64)
	if err != nil || err2 != nil || w > (1<<62)/100 || w*100+f <= 0 {
		return 0, errs.Invalid()
	}
	return w*100 + f, nil
}

func extractBillDate(raw string) (string, error) {
	s := cleanCell(raw)
	if len(s) >= 10 {
		d := strings.ReplaceAll(s[:10], "/", "-")
		if _, err := httpx.Date(d, time.DateOnly); err == nil {
			return d, nil
		}
	}
	return "", errs.Invalid()
}

func shouldSkipBillRow(txType, status string) bool {
	if txType == "" {
		return true
	}
	skipWords := []string{"关闭", "失败", "未付", "等待付款", "已取消"}
	for _, w := range skipWords {
		if strings.Contains(status, w) {
			return true
		}
	}
	if txType == "expense" && strings.Contains(status, "全额退款") {
		return true
	}
	return false
}

func matchBillCategory(cats []catChoice, typ, text string) *int64 {
	kw := map[string]string{
		"餐饮": "餐饮 美食 外卖 饭店 餐厅 早餐 午餐 晚餐 火锅 烧烤 面馆", "饮品": "咖啡 奶茶 瑞幸 星巴克 喜茶 茶百道 霸王茶姬 蜜雪",
		"交通": "交通 打车 滴滴 出租 地铁 公交 加油 停车 高铁 火车 机票", "购物": "购物 服饰 日用 百货 淘宝 京东 拼多多 超市 便利店 盒马",
		"居住": "房租 物业 水电 燃气 宽带 话费 住房 家居", "医疗": "医疗 医院 药店 诊所 药品 体检 挂号",
		"娱乐": "娱乐 电影 游戏 视频 音乐 会员 KTV 运动 健身", "学习": "学习 教育 书籍 课程 培训",
		"工资": "工资 薪水 薪酬 薪资 奖金 绩效", "理财": "理财 利息 基金 收益 分红", "礼金": "红包 礼金 转账 收款",
	}
	var bestID *int64
	bestScore := 0
	for _, cat := range cats {
		if cat.Type != typ {
			continue
		}
		score := 0
		if strings.Contains(text, cat.Name) {
			score = 3
		} else {
			for _, w := range strings.Fields(kw[cat.Name]) {
				if strings.Contains(text, w) {
					score = 2
					if cat.Name == "购物" {
						score = 1
					}
					break
				}
			}
		}
		if score > bestScore {
			id := cat.ID
			bestScore = score
			bestID = &id
		}
	}
	return bestID
}

func billReader(header []string, cats []catChoice) func(int, []string) ImportBatchLine {
	cols := headerIndexMap(header)
	return func(lineNo int, row []string) ImportBatchLine {
		cell := func(names ...string) string {
			for _, n := range names {
				if i, ok := cols[n]; ok && i < len(row) {
					if v := cleanCell(row[i]); v != "" {
						return v
					}
				}
			}
			return ""
		}
		r := ImportBatchLine{BillPreviewRow: BillPreviewRow{LineNo: lineNo, AccountMatch: "default"}}
		for _, column := range []string{"交易单号", "交易订单号", "交易号"} {
			value := cell(column)
			if strings.Trim(value, " /／-—–") != "" && value != "无" && !strings.EqualFold(value, "N/A") && !strings.EqualFold(value, "null") {
				r.OrderID = value
				break
			}
		}
		r.RowKey = r.OrderID
		r.PayMethod = cell("支付方式", "收/付款方式")
		r.Type = map[string]string{"支出": "expense", "收入": "income"}[cell("收/支")]
		peer, goods, cat := cell("交易对方"), cell("商品", "商品说明"), cell("交易分类", "交易类型")
		r.merchant, r.description = peer, goods
		if peer == "" && goods == "" {
			r.description = cat
		}
		r.Remark = strings.Trim(strings.Join([]string{peer, goods}, " · "), " ·")
		if r.Remark == "" {
			r.Remark = cat
		}
		if s := []rune(r.Remark); len(s) > 120 {
			r.Remark = string(s[:120])
		}
		status := cell("当前状态", "交易状态")
		var dateErr, amountErr error
		r.OccurredOn, dateErr = extractBillDate(cell("交易时间", "交易创建时间"))
		r.AmountCents, amountErr = parseYuanCents(cell("金额(元)", "金额"))
		_, orderErr := model.ValidateSyncKey(r.OrderID)
		switch {
		case r.Type == "":
			r.Status, r.Reason = "skipped", "非收支交易"
		case shouldSkipBillRow(r.Type, status):
			r.Status, r.Reason = "skipped", "交易状态为"+status
		case r.OrderID == "":
			r.Status, r.Reason = "invalid", "缺少交易单号，无法防重，请补全单号或手工记录"
		case dateErr != nil:
			r.Status, r.Reason = "invalid", "无效日期"
		case amountErr != nil:
			r.Status, r.Reason = "invalid", "无效金额"
		case orderErr != nil:
			r.Status, r.Reason = "invalid", "交易单号过长"
		default:
			r.CategoryID = matchBillCategory(cats, r.Type, cat+" "+peer+" "+goods)
			r.CategoryName = categoryName(cats, r.CategoryID)
		}
		return r
	}
}

func readBillRows(rows [][]string, header int, cats []catChoice) []ImportBatchLine {
	parse := billReader(rows[header], cats)
	lines := make([]ImportBatchLine, 0, len(rows)-header-1)
	seen := map[string]bool{}
	for i := header + 1; i < len(rows); i++ {
		r := parse(i+1, rows[i])
		if r.RowKey == "" || seen[r.RowKey] || strings.HasPrefix(r.RowKey, "row:") {
			r.RowKey = "row:" + strconv.Itoa(i+1)
		}
		seen[r.RowKey] = true
		lines = append(lines, r)
	}
	return lines
}
