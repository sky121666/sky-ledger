package bank

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const bankMaxCents int64 = 1<<53 - 1

type bankRequest struct {
	bankFile
	Columns         map[string]int `json:"columns"`
	AccountID       int64          `json:"account_id"`
	Start           string         `json:"start_on"`
	End             string         `json:"end_on"`
	Closing         *int64         `json:"closing_cents"`
	PositiveExpense bool           `json:"positive_expense"`
}

var bankNumber = regexp.MustCompile(`^[+-]?[¥￥]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?元?$`)
var bankSerialDate = regexp.MustCompile(`^[0-9]{1,7}(?:\.[0-9]+)?$`)
var bankDateSeparators = strings.NewReplacer("/", "-", ".", "-", "年", "-", "月", "-", "日", "", "T", " ")

func (s *bankSheet) date(value string) (string, bool) {
	if s.Format == "XLSX" && bankSerialDate.MatchString(value) {
		whole, _, _ := strings.Cut(value, ".")
		n, _ := strconv.Atoi(whole)
		base := time.Date(1899, 12, 31, 0, 0, 0, 0, time.UTC)
		if s.excel1904 {
			base = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)
		} else if n == 60 || n == 0 {
			return "", false
		} else if n > 60 {
			n--
		}
		d := base.AddDate(0, 0, n)
		return d.Format(time.DateOnly), d.Year() <= 9999
	}
	if t, e := time.Parse(time.RFC3339, value); e == nil {
		return t.Format(time.DateOnly), true
	}
	v := bankDateSeparators.Replace(value)
	for _, layout := range []string{"2006-1-2", "20060102", "2006-1-2 15:04:05", "2006-1-2 15:04", "20060102150405", "20060102 15:04:05"} {
		if t, e := time.Parse(layout, v); e == nil && t.Year() > 0 {
			return t.Format(time.DateOnly), true
		}
	}
	return "", false
}

func bankCents(raw string) (int64, bool) {
	if raw == "" || raw == "-" || raw == "--" {
		return 0, true
	}
	raw = strings.TrimSpace(strings.TrimSuffix(raw, "元"))
	raw = strings.TrimSpace(strings.TrimLeft(raw, "¥￥"))
	if strings.HasPrefix(raw, "(") && strings.HasSuffix(raw, ")") {
		raw = "-" + raw[1:len(raw)-1]
	}
	if !bankNumber.MatchString(raw) {
		return 0, false
	}
	n, err := model.ParseYuanCents(raw)
	if err != nil && strings.Trim(raw, "¥￥+-,0.") == "" {
		return 0, true
	}
	if err != nil || n > bankMaxCents {
		return 0, false
	}
	if strings.HasPrefix(raw, "-") {
		n = -n
	}
	return n, true
}

func bankDirection(value string) string {
	switch strings.ToLower(value) {
	case "收入", "收", "入", "入账", "转入", "存入", "贷记", "贷", "贷方", "还款", "退款", "退货", "income", "cr", "c", "+":
		return "income"
	case "支出", "支", "出", "出账", "转出", "支取", "借记", "借", "借方", "消费", "取现", "expense", "dr", "d", "-":
		return "expense"
	}
	return ""
}

func (b bankRequest) amount(row bankRecord) (string, int64, error) {
	cell := func(key string) string { return row.cell(b.Columns[key]) }
	bad := errs.BadRequest("金额无效，须为非零金额，最多两位小数")
	if b.Columns["amount"] == 0 {
		in, ok := bankCents(cell("income"))
		out, valid := bankCents(cell("expense"))
		if !ok || !valid || in == 0 && out == 0 {
			return "", 0, bad
		}
		if in != 0 && out != 0 || in < 0 {
			return "", 0, errs.BadRequest("收支列冲突，请检查列映射和符号")
		}
		if out < 0 {
			out = -out
		}
		if in > 0 {
			return "income", in, nil
		}
		return "expense", out, nil
	}
	n, ok := bankCents(cell("amount"))
	if !ok || n == 0 {
		return "", 0, bad
	}
	typ := "income"
	if (n < 0) != b.PositiveExpense {
		typ = "expense"
	}
	if b.Columns["direction"] > 0 {
		typ = bankDirection(cell("direction"))
		if typ == "" {
			return "", 0, errs.BadRequest("无法识别收支方向，请核对方向列")
		}
	}
	if n < 0 {
		n = -n
	}
	return typ, n, nil
}

func (b *bankRequest) parse() (*bankReport, error) {
	if b.AccountID <= 0 || b.Closing == nil || *b.Closing > bankMaxCents || *b.Closing < -bankMaxCents {
		return nil, errs.BadRequest("请选择账户并填写有效期末余额")
	}
	for _, v := range []string{b.Start, b.End} {
		if _, err := httpx.Date(v, time.DateOnly); err != nil || b.End < b.Start {
			return nil, errs.BadRequest("对账起止日期无效")
		}
	}
	s, err := bankReadFile(b.bankFile)
	if err != nil {
		return nil, err
	}
	if b.Columns == nil {
		b.Columns = s.Columns
	}
	used := map[int]bool{}
	for key, col := range b.Columns {
		if bankColumnAliases[key] == "" || col < 1 || col > len(s.Headers) || used[col] {
			return nil, errs.BadRequest("列映射无效或重复")
		}
		used[col] = true
	}
	split := b.Columns["expense"] != 0 || b.Columns["income"] != 0
	if b.Columns["date"] == 0 || split == (b.Columns["amount"] != 0) || split && b.Columns["direction"] != 0 {
		return nil, errs.BadRequest("请选择日期，并在单列金额和收支拆列中任选一种")
	}
	r := &bankReport{Format: s.Format, PaymentChannel: s.PaymentChannel}
	r.AccountID, r.Start, r.End, r.Closing = b.AccountID, b.Start, b.End, *b.Closing
	seen := map[string]int{}
	for _, row := range s.rows {
		d, ok := s.date(row.cell(b.Columns["date"]))
		if !ok {
			return nil, errs.BadRequest(fmt.Sprintf("第 %d 行日期无效，请检查日期列或移除汇总行", row.line))
		}
		if d < b.Start || d > b.End {
			r.Outside++
			continue
		}
		typ, n, e := b.amount(row)
		if e != nil {
			return nil, errs.BadRequest(fmt.Sprintf("第 %d 行%s", row.line, e.Error()))
		}
		ref := row.cell(b.Columns["reference"])
		if ref == "-" || ref == "--" || ref == "/" {
			ref = ""
		}
		if _, e = model.ValidateSyncKey(ref); e != nil {
			return nil, errs.BadRequest(fmt.Sprintf("第 %d 行流水号过长", row.line))
		}
		entry := bankEntry{OccurredOn: d, Type: typ, Amount: n, Remark: row.cell(b.Columns["remark"]), Reference: ref}
		if len(entry.Remark) > 512 {
			return nil, errs.BadRequest(fmt.Sprintf("第 %d 行摘要超过 512 字节", row.line))
		}
		pm := row.cell(b.Columns["payment_method"])
		if pm == "-" || pm == "--" || pm == "/" {
			pm = ""
		}
		ch := s.PaymentChannel
		if ch == "" && pm != "" {
			ch = inferLineChannel(pm)
		}
		line := bankLine{bankEntry: entry, LineNo: row.line, PaymentMethod: pm, PaymentChannel: ch}
		line.identify(b.AccountID, seen)
		r.Lines = append(r.Lines, line)
	}
	if len(r.Lines) == 0 {
		return nil, errs.BadRequest("所选期间内没有银行明细，请检查日期或表头")
	}
	return r, nil
}

func (line *bankLine) identify(account int64, seen map[string]int) {
	key := model.Digest([]any{account, "ref", line.Reference})
	if line.Reference == "" {
		key = model.Digest([]any{account, line.OccurredOn, line.Type, line.Amount, strings.ToLower(line.Remark)})
	}
	seen[key]++
	line.key = key
	if line.Reference == "" {
		line.key = model.Digest([]any{key, seen[key]})
		line.similar = seen[key] > 1
	} else if seen[key] > 1 {
		line.Status, line.Reason, line.Locked = "duplicate", "文件内流水号重复，已拦截", true
	}
}
