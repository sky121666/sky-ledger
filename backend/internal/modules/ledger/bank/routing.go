package bank

import (
	"regexp"
	"strings"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/db"
)

var tailDigits = regexp.MustCompile(`(?:尾号|[(\[（])\s*(\d{4})\s*[)\]）]?|\b(\d{4})\b`)

var bankAliases = [][]string{
	{"招行", "招商银行", "招商"},
	{"工行", "工商银行", "工商"},
	{"建行", "建设银行", "建设"},
	{"农行", "农业银行", "农业"},
	{"中行", "中国银行"},
	{"交行", "交通银行", "交通"},
	{"邮储", "邮政储蓄", "中国邮政"},
	{"中信", "中信银行"},
	{"光大", "光大银行"},
	{"民生", "民生银行"},
	{"浦发", "浦发银行", "浦东发展"},
	{"兴业", "兴业银行"},
	{"平安", "平安银行"},
	{"广发", "广发银行"},
	{"华夏", "华夏银行"},
	{"北京银行"},
	{"上海银行"},
	{"微众", "微众银行"},
	{"网商", "网商银行"},
}

func detectPaymentChannel(preamble []bankRecord, headers []string) string {
	for _, row := range preamble {
		joined := strings.Join(row.values, " ")
		if strings.Contains(joined, "微信支付") || strings.Contains(joined, "微信账单") || strings.Contains(joined, "微信昵称") {
			return "wechat"
		}
		if strings.Contains(joined, "支付宝") {
			return "alipay"
		}
	}
	var hasPayMethod, hasWechatHint, hasAlipayHint bool
	for _, h := range headers {
		clean := bankCleanHeader.Replace(strings.ToLower(h))
		switch clean {
		case "收付款方式":
			hasAlipayHint = true
		case "支付方式":
			hasPayMethod = true
		case "当前状态", "商户单号":
			hasWechatHint = true
		case "交易状态", "商品说明":
			hasAlipayHint = true
		}
	}
	if hasAlipayHint {
		return "alipay"
	}
	if hasPayMethod && hasWechatHint {
		return "wechat"
	}
	return ""
}

func inferLineChannel(method string) string {
	switch {
	case strings.Contains(method, "微信") || method == "零钱" || strings.Contains(method, "零钱通"):
		return "wechat"
	case strings.Contains(method, "支付宝") || strings.Contains(method, "余额宝") || strings.Contains(method, "花呗"):
		return "alipay"
	default:
		return ""
	}
}

func extractTailDigits(s string) string {
	m := tailDigits.FindStringSubmatch(s)
	if len(m) < 3 {
		return ""
	}
	if m[1] != "" {
		return m[1]
	}
	return m[2]
}

func stripParens(s string) string {
	s = strings.TrimSpace(s)
	for _, pair := range [][2]string{{"(", ")"}, {"（", "）"}, {"[", "]"}} {
		for {
			start := strings.Index(s, pair[0])
			end := strings.Index(s, pair[1])
			if start < 0 || end <= start {
				break
			}
			s = strings.TrimSpace(s[:start] + s[end+len(pair[1]):])
		}
	}
	return s
}

func matchPaymentAccount(method string, list []accounts.Account, fallback int64) int64 {
	raw := strings.TrimSpace(method)
	if raw == "" {
		return fallback
	}
	lower := strings.ToLower(raw)
	base := strings.ToLower(stripParens(raw))
	tail := extractTailDigits(raw)

	for _, a := range list {
		name := strings.ToLower(strings.TrimSpace(a.Name))
		if name == lower || (base != "" && name == base) {
			return a.ID
		}
	}

	// Specific wallet / credit product keywords
	if strings.Contains(raw, "零钱通") {
		for _, a := range list {
			if strings.Contains(a.Name, "零钱通") {
				return a.ID
			}
		}
	} else if raw == "零钱" || strings.Contains(raw, "微信零钱") {
		for _, a := range list {
			if strings.Contains(a.Name, "微信零钱") || (strings.Contains(a.Name, "零钱") && !strings.Contains(a.Name, "零钱通")) {
				return a.ID
			}
		}
	}
	if strings.Contains(raw, "余额宝") {
		for _, a := range list {
			if strings.Contains(a.Name, "余额宝") {
				return a.ID
			}
		}
	}
	if strings.Contains(raw, "花呗") {
		for _, a := range list {
			if strings.Contains(a.Name, "花呗") {
				return a.ID
			}
		}
	}
	if raw == "账户余额" || strings.Contains(raw, "支付宝余额") {
		for _, a := range list {
			if strings.Contains(a.Name, "支付宝") && !strings.Contains(a.Name, "花呗") && !strings.Contains(a.Name, "余额宝") {
				return a.ID
			}
		}
	}

	isCredit := strings.Contains(raw, "信用卡") || strings.Contains(raw, "贷记卡")
	isDebit := strings.Contains(raw, "储蓄卡") || strings.Contains(raw, "借记卡")

	bestID, bestScore := fallback, 0
	for _, a := range list {
		score := 0
		name := strings.ToLower(a.Name)
		if tail != "" && strings.Contains(a.Name, tail) {
			score += 10
		}
		for _, group := range bankAliases {
			inMethod, inName := false, false
			for _, alias := range group {
				if strings.Contains(raw, alias) {
					inMethod = true
				}
				if strings.Contains(a.Name, alias) {
					inName = true
				}
			}
			if inMethod && inName {
				score += 5
				break
			}
		}
		if base != "" && (strings.Contains(name, base) || strings.Contains(base, name)) {
			score += 4
		}
		if score > 0 {
			if isCredit {
				if a.Type == "credit" {
					score += 3
				} else {
					score -= 4
				}
			} else if isDebit {
				if a.Type == "bank" {
					score += 3
				} else {
					score -= 4
				}
			}
		}
		if score > bestScore {
			bestID, bestScore = a.ID, score
		}
	}
	return bestID
}

func (r *bankReport) resolvePaymentAccounts(q db.Query) error {
	hasMethod := false
	for _, ln := range r.Lines {
		if ln.PaymentMethod != "" {
			hasMethod = true
			break
		}
	}
	if !hasMethod {
		return nil
	}
	list, err := db.Select[accounts.Account](q, "select * from accounts where is_archived=0 order by sort_order,id")
	if err != nil {
		return err
	}
	for i := range r.Lines {
		ln := &r.Lines[i]
		if ln.PaymentMethod == "" {
			continue
		}
		matched := matchPaymentAccount(ln.PaymentMethod, list, r.AccountID)
		ln.SuggestedAccountID = &matched
	}
	return nil
}
