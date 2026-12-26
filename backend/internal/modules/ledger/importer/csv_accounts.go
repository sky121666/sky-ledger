package importer

import (
	"regexp"
	"strings"

	"sky-ledger/internal/platform/db"
)

type billAcc struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	Note    string `json:"note"`
	Balance int64  `json:"balance_cents"`
}

var tailDigitsRE = regexp.MustCompile(`(?:^|[^0-9])(\d{4})(?:[^0-9]|$)`)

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
	{"北京银行", "北京银行"},
	{"上海银行", "上海银行"},
	{"华夏银行", "华夏"},
	{"浙商银行", "浙商"},
	{"宁波银行", "宁波银行"},
	{"江苏银行", "江苏银行"},
}

func loadBillAccounts(q db.Query) ([]billAcc, error) {
	return db.Select[billAcc](q, "select id,name,type,note,balance_cents from accounts where is_archived=0 order by sort_order,id")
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
	return strings.Contains(pm, "信用卡") || strings.Contains(pm, "花呗") || strings.Contains(pm, "信用购") ||
		strings.Contains(pm, "白条") || strings.Contains(pm, "分付") || strings.Contains(pm, "月付")
}

func isWealthName(name string) bool {
	return strings.Contains(name, "理财") || strings.Contains(name, "基金") || strings.Contains(name, "定期")
}

var accountDigits = regexp.MustCompile(`[0-9]+`)
var otherBank = regexp.MustCompile(`[\p{Han}]{1,10}银行`)

func bankName(s string) string {
	for _, b := range bankAliases {
		if strings.Contains(s, b.full) || strings.Contains(s, b.short) {
			return b.short
		}
	}
	return otherBank.FindString(s)
}

func hasOtherTail(s, tail string) bool {
	for _, n := range accountDigits.FindAllString(s, -1) {
		if len(n) == 4 && n != tail {
			return true
		}
	}
	return false
}

func walletPredicate(source, pm string) func(billAcc) bool {
	switch {
	case strings.Contains(pm, "花呗") || strings.Contains(pm, "信用购"):
		return func(a billAcc) bool {
			return a.Type == "credit" && (strings.Contains(a.Name, "花呗") || strings.Contains(a.Name, "信用购"))
		}
	case strings.Contains(pm, "分付"):
		return func(a billAcc) bool {
			return a.Type == "credit" && strings.Contains(a.Name, "分付")
		}
	case strings.Contains(pm, "白条"):
		return func(a billAcc) bool {
			return a.Type == "credit" && strings.Contains(a.Name, "白条")
		}
	case strings.Contains(pm, "抖音月付"):
		return func(a billAcc) bool {
			return a.Type == "credit" && strings.Contains(a.Name, "抖音月付")
		}
	case strings.Contains(pm, "美团月付"):
		return func(a billAcc) bool {
			return a.Type == "credit" && strings.Contains(a.Name, "美团月付")
		}
	case strings.Contains(pm, "余额宝"):
		return func(a billAcc) bool {
			return (a.Type == "wallet" || a.Type == "investment") && strings.Contains(a.Name, "余额宝")
		}
	case strings.Contains(pm, "零钱通"):
		return func(a billAcc) bool {
			return (a.Type == "wallet" || a.Type == "investment") && strings.Contains(a.Name, "零钱通")
		}
	case strings.Contains(pm, "小金库"):
		return func(a billAcc) bool {
			return (a.Type == "wallet" || a.Type == "investment") && strings.Contains(a.Name, "小金库")
		}
	case strings.Contains(pm, "零钱"):
		return func(a billAcc) bool {
			return a.Type == "wallet" && !strings.Contains(a.Name, "零钱通") &&
				(strings.Contains(a.Name, "微信") || strings.Contains(a.Name, "零钱"))
		}
	case strings.Contains(pm, "账户余额"), source == "alipay" && (pm == "余额" || pm == "支付宝余额"):
		return func(a billAcc) bool {
			return a.Type == "wallet" && !strings.Contains(a.Name, "余额宝") && strings.Contains(a.Name, "支付宝")
		}
	}
	return nil
}

type cardHints struct {
	bank, tail    string
	credit, debit bool
}

func (h cardHints) contradicts(a billAcc, bank string) bool {
	if h.credit && a.Type != "credit" || h.debit && a.Type != "bank" {
		return true
	}
	if h.bank != "" && bank != "" && bank != h.bank {
		return true
	}
	return h.tail != "" && hasOtherTail(a.Name+" "+a.Note, h.tail)
}

// Never use sort order or a default account to break ties. One full match
// beats partial evidence. Separate bank-only and tail-only matches require
// a choice, because neither establishes that both clues describe one card.
func resolveBillAccount(accs []billAcc, source, raw string, defaultID int64) (int64, string) {
	pm := primaryPayMethod(raw)
	wallet := walletPredicate(source, pm)
	h := cardHints{bank: bankName(pm), credit: isCreditMethod(pm) || strings.Contains(pm, "贷记卡"),
		debit: strings.Contains(pm, "储蓄卡") || strings.Contains(pm, "借记")}
	if m := tailDigitsRE.FindStringSubmatch(pm); m != nil {
		h.tail = m[1]
	}
	var exact, partial []int64
	conflict, tailConflict := false, false
	for _, a := range accs {
		if wallet != nil {
			if wallet(a) {
				exact = append(exact, a.ID)
			}
			continue
		}
		if a.Type != "bank" && a.Type != "credit" || isWealthName(a.Name) {
			continue
		}
		name, note := bankName(a.Name), bankName(a.Note)
		bank := name
		if bank == "" {
			bank = note
		}
		tailMatch := containsIsolatedDigits(a.Name+" "+a.Note, h.tail)
		bankMatch := h.bank != "" && h.bank == bank
		generic := h.tail == "" && h.bank == "" && strings.Contains(pm, "银行")
		relevant := tailMatch || bankMatch || generic
		if h.contradicts(a, bank) || name != "" && note != "" && name != note {
			if relevant || a.ID == defaultID && (h.bank != "" || h.tail != "") {
				conflict = true
			}
			tailConflict = tailConflict || tailMatch
			continue
		}
		if !relevant {
			continue
		}
		if (h.bank == "" || bankMatch) && (h.tail == "" || tailMatch) {
			exact = append(exact, a.ID)
		} else {
			partial = append(partial, a.ID)
		}
	}
	switch {
	case len(exact) == 1:
		return exact[0], "auto"
	case len(exact) > 1 || len(partial) > 1 || tailConflict:
		return 0, "ambiguous"
	case len(partial) == 1:
		return partial[0], "auto"
	case conflict:
		return 0, "ambiguous"
	default:
		return defaultID, "default"
	}
}
