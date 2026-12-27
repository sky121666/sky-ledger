package bank

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const (
	bankMaxBytes = 4 << 20
	bankMaxRows  = 3000
	bankMaxCols  = 64
)

type bankFile struct {
	Content   []byte `json:"content"`
	HeaderRow int    `json:"header_row"`
}

type bankSheet struct {
	Format         string         `json:"format"`
	HeaderRow      int            `json:"header_row"`
	Headers        []string       `json:"headers"`
	Columns        map[string]int `json:"columns"`
	PaymentChannel string         `json:"payment_channel,omitempty"`
	Start          string         `json:"start_on,omitempty"`
	End            string         `json:"end_on,omitempty"`
	excel1904      bool
	rows           []bankRecord
}

type bankRecord struct {
	line   int
	values []string
}

func (r bankRecord) cell(col int) string {
	if col <= 0 || col > len(r.values) {
		return ""
	}
	return r.values[col-1]
}

func bankReadFile(file bankFile) (*bankSheet, error) {
	if len(file.Content) == 0 || len(file.Content) > bankMaxBytes || file.HeaderRow < 0 {
		return nil, errs.BadRequest("请选择不超过 4 MiB 的 CSV 或 XLSX 账单")
	}
	s := &bankSheet{}
	var err error
	if bytes.HasPrefix(file.Content, []byte("PK\x03\x04")) {
		s.Format = "XLSX"
		err = s.readExcel(file.Content)
	} else {
		err = s.readCSV(file.Content)
	}
	if err != nil {
		return nil, err
	}
	best, score := -1, -1
	for i, r := range s.rows {
		if file.HeaderRow != 0 && r.line != file.HeaderRow {
			continue
		}
		if file.HeaderRow == 0 && i >= 40 {
			break
		}
		cols := bankGuess(r.values)
		n := len(cols)
		if cols["date"] > 0 {
			n += 3
		}
		if len(r.values) >= 2 && n > score {
			best, score = i, n
			s.HeaderRow, s.Headers, s.Columns = r.line, r.values, cols
		}
	}
	if best < 0 || best+1 >= len(s.rows) {
		return nil, errs.BadRequest("未找到表头或明细，请检查表头行号与分隔符")
	}
	s.PaymentChannel = detectPaymentChannel(s.rows[:best], s.Headers)
	s.rows = s.rows[best+1:]
	if len(s.rows) > bankMaxRows {
		return nil, errs.BadRequest("每次最多导入 3000 行，请按期间拆分")
	}
	for _, row := range s.rows {
		if d, ok := s.date(row.cell(s.Columns["date"])); ok {
			if s.Start == "" || d < s.Start {
				s.Start = d
			}
			if d > s.End {
				s.End = d
			}
		}
	}
	return s, nil
}

func bankInspect(c *httpx.C) (any, error) {
	v, err := httpx.Bind[bankFile](c)
	if err != nil {
		return nil, err
	}
	return bankReadFile(v)
}

func (s *bankSheet) add(line int, cells []string) error {
	if len(cells) > bankMaxCols || len(s.rows) >= bankMaxRows+40 {
		return errs.BadRequest("账单超过 64 列或 3000 行明细，请拆分")
	}
	blank := true
	for i, value := range cells {
		v := strings.TrimSpace(value)
		if len(v) > 2048 || strings.ContainsRune(v, 0) {
			return errs.BadRequest(fmt.Sprintf("第 %d 行单元格过长或含无效字符", line))
		}
		if strings.HasPrefix(v, "=") || strings.HasPrefix(v, "@") || (len(v) > 1 && (v[0] == '+' || v[0] == '-') && strings.Trim(v, "-") != "" && !bankNumber.MatchString(v)) {
			return errs.BadRequest(fmt.Sprintf("第 %d 行含公式或特殊前缀，请粘贴为纯值后导入", line))
		}
		cells[i] = v
		if v != "" {
			blank = false
		}
	}
	if !blank {
		s.rows = append(s.rows, bankRecord{line, cells})
	}
	return nil
}

func (s *bankSheet) readCSV(raw []byte) error {
	s.Format = "CSV · UTF-8"
	raw = bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	if !utf8.Valid(raw) {
		s.Format = "CSV · GBK"
		var err error
		raw, err = simplifiedchinese.GBK.NewDecoder().Bytes(raw)
		if err != nil || bytes.Contains(raw, []byte("\ufffd")) {
			return errs.BadRequest("无法解码，请另存为 UTF-8 或 GBK CSV")
		}
	}
	if bytes.IndexByte(raw, 0) >= 0 {
		return errs.BadRequest("无法识别文件，请使用 CSV 或 XLSX 格式")
	}
	reader := csv.NewReader(bytes.NewReader(raw))
	reader.FieldsPerRecord = -1
	maxDelims := 0
	for _, sep := range []byte{',', '\t', ';'} {
		peak := 0
		for line := range bytes.Lines(raw) {
			n := bytes.Count(line, []byte{sep})
			if n > 512 {
				return errs.BadRequest("CSV 单行过长，请检查分隔符")
			}
			peak = max(peak, n)
		}
		if peak > maxDelims {
			maxDelims, reader.Comma = peak, rune(sep)
		}
	}
	for {
		row, err := reader.Read()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return errs.BadRequest("CSV 引号或分隔符错误，请核对文件格式")
		}
		line, _ := reader.FieldPos(0)
		if err = s.add(line, row); err != nil {
			return err
		}
	}
}

var bankColumnAliases = map[string]string{
	"date":      "交易日期 交易日 记账日期 入账日期 交易时间 交易日期时间 日期 账务日期 交易年月日 记账日 入账日 转账日期 记账时间 交易日期及时间 date occurred_on",
	"amount":    "交易金额 交易额 记账金额 金额 发生金额 发生额 交易币金额 人民币金额 入账金额 本币金额 交易金额人民币 amount",
	"direction": "收支 收支类型 收支方向 借贷 借贷标志 借贷方向 借贷标识 借贷记 交易方向 资金方向 收支标志 方向 direction type",
	"income":    "收入 收入金额 收入额 贷方发生额 贷方金额 贷记金额 贷方 转入金额 存入 存入金额 入账 存入额 贷方发生金额 income",
	"expense":   "支出 支出额 支出金额 借方发生额 借方金额 借记金额 借方 转出金额 支取 支取金额 取出金额 支取额 借方发生金额 expense",
	"remark":         "摘要 摘要信息 交易摘要 交易说明 交易描述 交易详情 交易名称 用途 交易备注 备注 交易内容 商户名称 交易对方 对方户名 对方名称 交易类型 remark description",
	"reference":      "流水号 交易流水号 银行流水号 交易流水 凭证号 交易单号 交易编号 交易序号 订单号 交易订单号 参考号 交易参考号 业务流水号 流水序号 外部单号 reference external_ref",
	"payment_method": "支付方式 收付款方式 付款方式 支付渠道 付款账户 资金渠道 payment_method",
}

var bankCleanHeader = strings.NewReplacer("（元）", "", "(元)", "", "（人民币）", "", "(人民币)", "", "(人民币元)", "", "（人民币元）", "", "(rmb)", "", "（rmb）", "", " ", "", "/", "", "\t", "")

func bankGuess(headers []string) map[string]int {
	out := map[string]int{}
	for k, aliases := range bankColumnAliases {
		for _, alias := range strings.Fields(aliases) {
			for i, h := range headers {
				if bankCleanHeader.Replace(strings.ToLower(h)) == alias && out[k] == 0 {
					out[k] = i + 1
				}
			}
		}
	}
	if out["income"] != 0 || out["expense"] != 0 {
		delete(out, "amount")
		delete(out, "direction")
	}
	return out
}
