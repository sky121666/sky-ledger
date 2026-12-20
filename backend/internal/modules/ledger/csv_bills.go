package ledger

import (
	"database/sql"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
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

func importThirdPartyBill(c *httpx.C, source string, rows [][]string, headerIdx int, req csvRequest) (any, error) {
	if req.DefaultAccountID <= 0 {
		return nil, errs.Invalid()
	}
	autoMatch := req.AutoMatchAccount == nil || *req.AutoMatchAccount
	skipManualDup := req.SkipManualDuplicates == nil || *req.SkipManualDuplicates
	forced := map[string]bool{}
	for _, k := range req.ForceRowKeys {
		forced[strings.TrimSpace(k)] = true
	}
	cols := headerIndexMap(rows[headerIdx])
	cell := func(row []string, names ...string) string {
		for _, n := range names {
			if idx, ok := cols[n]; ok && idx < len(row) {
				if v := cleanCell(row[idx]); v != "" {
					return v
				}
			}
		}
		return ""
	}
	cats, err := db.Select[catChoice](c.Q, "select id,name,type from categories order by sort_order,id")
	if err != nil {
		return nil, err
	}
	accs, err := loadBillAccounts(c.Q)
	if err != nil {
		return nil, err
	}
	accNames := map[int64]string{}
	for _, a := range accs {
		accNames[a.ID] = a.Name
	}
	var buckets map[string][]*manualCandidate
	if skipManualDup {
		if buckets, err = loadManualBuckets(c.Q); err != nil {
			return nil, err
		}
	}
	prefix := map[string]string{"wechat": "bill:wx:", "alipay": "bill:ali:"}[source]
	sourceTag := map[string]string{"wechat": "微信账单", "alipay": "支付宝账单"}[source]
	imported, readyCount, skipped, duplicated, matchedAccounts := 0, 0, 0, 0, 0
	failures := []string{}
	conflicts := []BillConflict{}
	previewRows := []BillPreviewRow{}
	routeStats := map[int64]*AccountRouteStat{}

	for i := headerIdx + 1; i < len(rows); i++ {
		row := rows[i]
		txType := map[string]string{"支出": "expense", "收入": "income"}[cell(row, "收/支")]
		if shouldSkipBillRow(txType, cell(row, "当前状态", "交易状态")) {
			skipped++
			continue
		}
		dateStr, err := extractBillDate(cell(row, "交易时间", "交易创建时间"))
		if err != nil {
			skipped++
			continue
		}
		amtCents, err := parseYuanCents(cell(row, "金额(元)", "金额"))
		if err != nil {
			failures = append(failures, "无效金额行 "+strconv.Itoa(i+1))
			skipped++
			continue
		}
		orderID := cell(row, "交易单号", "交易订单号", "交易号")
		rowKey := orderID
		if rowKey == "" {
			rowKey = "row:" + strconv.Itoa(i+1)
		}
		idempKey := ""
		if orderID != "" {
			idempKey = prefix + orderID
			var exists bool
			if err := c.Q.QueryRow("select exists(select 1 from requests where key=?)", idempKey).Scan(&exists); err == nil && exists {
				duplicated++
				skipped++
				continue
			}
		}
		payMethod := cell(row, "支付方式", "收/付款方式")
		accountID := req.DefaultAccountID
		if autoMatch {
			var matched bool
			accountID, matched = resolveBillAccount(accs, source, payMethod, req.DefaultAccountID)
			if matched {
				matchedAccounts++
			}
		}
		peer, goods, catText := cell(row, "交易对方"), cell(row, "商品", "商品说明"), cell(row, "交易分类", "交易类型")
		remark := strings.Trim(strings.Join([]string{peer, goods}, " · "), " ·")
		if remark == "" {
			remark = catText
		}
		if r := []rune(remark); len(r) > 120 {
			remark = string(r[:120])
		}
		catID := matchBillCategory(cats, txType, catText+" "+peer+" "+goods)
		localCatID := catID
		if req.DryRun {
			previewRows = append(previewRows, billPreviewRow(rowKey, dateStr, txType, amtCents, remark, payMethod, accNames[accountID], cats, catID))
		}
		if skipManualDup {
			if cand, score, reason := matchManualCandidate(buckets, dateStr, txType, amtCents, accountID, localCatID, remark, !forced[rowKey]); cand != nil {
				conflicts = append(conflicts, BillConflict{
					RowKey: rowKey, OccurredOn: dateStr, Type: txType, AmountCents: amtCents,
					Remark: remark, PayMethod: payMethod, AccountName: accNames[accountID],
					ExistingID: cand.ID, ExistingRemark: cand.Remark, ExistingAccountName: cand.AccountName,
					Score: score, Reason: reason,
				})
				if !forced[rowKey] {
					if !req.DryRun {
						if idempKey != "" {
							_, _ = c.Q.Exec("insert or ignore into requests(key,response) values(?,?)", idempKey, `{"dedup":"manual"}`)
						}
						_, _ = c.Q.Exec("insert or ignore into requests(key,response) values(?,?)", "bill:reconciled:"+strconv.FormatInt(cand.ID, 10), `{"dedup":"reconciled"}`)
					}
					duplicated++
					skipped++
					continue
				}
			}
		}
		if overrideID, ok := req.CategoryOverrides[rowKey]; ok {
			catID = applyCategoryOverride(cats, txType, catID, overrideID)
		}
		if req.DryRun {
			readyCount++
			addRouteStat(routeStats, accountID, accNames[accountID], amtCents)
			continue
		}
		in := Input{Type: txType, AmountCents: amtCents, AccountID: accountID, CategoryID: catID, Tags: Tags{sourceTag}, OccurredOn: dateStr, Remark: remark}
		if _, err = c.Q.Exec("savepoint bill_line"); err != nil {
			return nil, err
		}
		tx, werr := write(c, 0, in)
		if werr != nil {
			_, _ = c.Q.Exec("rollback to bill_line")
			failures = append(failures, "无效行 "+strconv.Itoa(i+1))
			skipped++
		} else {
			if idempKey != "" {
				if raw, e := json.Marshal(tx); e == nil {
					if _, e = c.Q.Exec("insert into requests(key,response) values(?,?)", idempKey, string(raw)); e != nil && e != sql.ErrNoRows {
						_, _ = c.Q.Exec("rollback to bill_line")
						duplicated++
						skipped++
						_, _ = c.Q.Exec("release bill_line")
						continue
					}
				}
			}
			imported++
			addRouteStat(routeStats, accountID, accNames[accountID], amtCents)
		}
		_, _ = c.Q.Exec("release bill_line")
	}
	return gin.H{
		"dry_run": req.DryRun, "ready_count": readyCount, "imported": imported,
		"skipped": skipped, "duplicated": duplicated, "matched_accounts": matchedAccounts,
		"source": source, "account_breakdown": sortedRouteStats(routeStats),
		"conflicts": conflicts, "preview_rows": previewRows, "errors": failures,
	}, nil
}
