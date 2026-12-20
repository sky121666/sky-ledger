package ledger

import (
	"regexp"
	"strings"

	"sky-ledger/internal/platform/db"
)

type billAcc struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
	Note string `json:"note"`
}

var tailDigitsRE = regexp.MustCompile(`[（(](\d{4})[)）]`)

var bankAliases = []struct {
	full  string
	short string
}{
	{"招商银行", "招行"},
	{"工商银行", "工行"},
	{"建设银行", "建行"},
	{"农业银行", "农行"},
	{"中国银行", "中行"},
	{"交通银行", "交行"},
	{"邮储银行", "邮储"},
	{"邮政储蓄", "邮储"},
	{"兴业银行", "兴业"},
	{"平安银行", "平安"},
	{"中信银行", "中信"},
	{"光大银行", "光大"},
	{"浦发银行", "浦发"},
	{"民生银行", "民生"},
	{"广发银行", "广发"},
}

func loadBillAccounts(q db.Query) ([]billAcc, error) {
	return db.Select[billAcc](q, "select id,name,type,note from accounts where is_archived=0 order by sort_order,id")
}

func containsIsolatedDigits(text, digits string) bool {
	if digits == "" {
		return false
	}
	start := 0
	for {
		idx := strings.Index(text[start:], digits)
		if idx < 0 {
			return false
		}
		pos := start + idx
		leftOK := pos == 0 || text[pos-1] < '0' || text[pos-1] > '9'
		end := pos + len(digits)
		rightOK := end == len(text) || text[end] < '0' || text[end] > '9'
		if leftOK && rightOK {
			return true
		}
		start = pos + 1
	}
}

func primaryPayMethod(raw string) string {
	s := cleanCell(raw)
	if i := strings.IndexAny(s, "&+"); i > 0 {
		s = strings.TrimSpace(s[:i])
	}
	return s
}

func isCreditMethod(pm string) bool {
	return strings.Contains(pm, "信用卡") || strings.Contains(pm, "花呗") || strings.Contains(pm, "白条")
}

func isWealthName(name string) bool {
	return strings.Contains(name, "理财") || strings.Contains(name, "基金") || strings.Contains(name, "定期")
}

func matchByName(accs []billAcc, pred func(billAcc) bool) (int64, bool) {
	for _, a := range accs {
		if pred(a) {
			return a.ID, true
		}
	}
	return 0, false
}

func resolveBillAccount(accs []billAcc, source, rawPayMethod string, defaultID int64) (int64, bool) {
	pm := primaryPayMethod(rawPayMethod)
	if pm == "" || pm == "/" {
		return defaultID, false
	}
	credit := isCreditMethod(pm)

	// 1. Exact 4-digit card tail inside parentheses against account name or note.
	if m := tailDigitsRE.FindStringSubmatch(pm); m != nil {
		tail := m[1]
		if id, ok := matchByName(accs, func(a billAcc) bool {
			if credit && a.Type != "credit" {
				return false
			}
			if !credit && strings.Contains(pm, "储蓄") && a.Type == "credit" {
				return false
			}
			return containsIsolatedDigits(a.Name, tail) || containsIsolatedDigits(a.Note, tail)
		}); ok {
			return id, true
		}
	}

	// 2. Native platform wallet / credit lines.
	if strings.Contains(pm, "花呗") || strings.Contains(pm, "白条") {
		kw := "花呗"
		if strings.Contains(pm, "白条") {
			kw = "白条"
		}
		if id, ok := matchByName(accs, func(a billAcc) bool {
			return a.Type == "credit" && strings.Contains(a.Name, kw)
		}); ok {
			return id, true
		}
		return defaultID, false
	}
	if strings.Contains(pm, "零钱") {
		if id, ok := matchByName(accs, func(a billAcc) bool {
			return a.Type == "wallet" && (strings.Contains(a.Name, "微信") || strings.Contains(a.Name, "零钱"))
		}); ok {
			return id, true
		}
		return defaultID, false
	}
	if strings.Contains(pm, "余额宝") || strings.Contains(pm, "账户余额") || (source == "alipay" && pm == "余额") {
		if id, ok := matchByName(accs, func(a billAcc) bool {
			return a.Type == "wallet" && (strings.Contains(a.Name, "支付宝") || strings.Contains(a.Name, "余额宝"))
		}); ok {
			return id, true
		}
		return defaultID, false
	}

	// 3. Bank alias match with strict credit vs debit/wealth isolation.
	for _, ba := range bankAliases {
		if !strings.Contains(pm, ba.full) && !strings.Contains(pm, ba.short) {
			continue
		}
		if credit {
			if id, ok := matchByName(accs, func(a billAcc) bool {
				return a.Type == "credit" && (strings.Contains(a.Name, ba.full) || strings.Contains(a.Name, ba.short))
			}); ok {
				return id, true
			}
			return defaultID, false
		}
		if id, ok := matchByName(accs, func(a billAcc) bool {
			return a.Type == "bank" && !isWealthName(a.Name) && (strings.Contains(a.Name, ba.full) || strings.Contains(a.Name, ba.short))
		}); ok {
			return id, true
		}
		break
	}

	// 4. Fallback for generic single bank card when user only tracks one non-wealth bank account.
	if !credit && strings.Contains(pm, "银行") {
		var banks []billAcc
		for _, a := range accs {
			if a.Type == "bank" && !isWealthName(a.Name) {
				banks = append(banks, a)
			}
		}
		if len(banks) == 1 {
			return banks[0].ID, true
		}
	}

	return defaultID, false
}
