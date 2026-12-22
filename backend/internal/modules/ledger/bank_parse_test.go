package ledger

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
)

func parseBankSample(data []byte, columns map[string]int) (*bankReport, error) {
	closing := int64(0)
	req := bankRequest{bankFile: bankFile{Content: data}, Columns: columns, AccountID: 1, Start: "2026-12-01", End: "2026-12-31", Closing: &closing}
	return req.parse()
}

func TestBankSplitGBKAndManual(t *testing.T) {
	gbk, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte("账户明细\n交易时间,借方发生额,贷方发生额,备注,流水号\n2026/12/18 08:10:02,\"1,010.05\",0.00,咖啡,AB\n20261219,,￥10.11,冲正,AC"))
	if err != nil {
		t.Fatal(err)
	}
	r, err := parseBankSample(gbk, nil)
	if err != nil || len(r.Lines) != 2 || r.Lines[0].Amount != 101005 || r.Lines[0].Type != "expense" || r.Lines[1].Amount != 1011 || r.Lines[1].Type != "income" {
		t.Fatal(r, err)
	}
	r, err = parseBankSample([]byte("a;b;c;d\n2026年12月1日;-0.01;小卖部;ABC"), map[string]int{"date": 1, "amount": 2, "remark": 3, "reference": 4})
	if err != nil || r.Lines[0].Amount != 1 || r.Lines[0].Type != "expense" || r.Lines[0].OccurredOn != "2026-12-01" || r.Lines[0].Reference != "ABC" {
		t.Fatal(r, err)
	}
}

func bankWorkbook(t *testing.T, formula string, large bool) []byte {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	write := func(name, value string) {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write([]byte(value)); err != nil {
			t.Fatal(err)
		}
	}
	write("xl/workbook.xml", `<workbook xmlns:r="rels"><sheets><sheet r:id="r1"/></sheets></workbook>`)
	write("xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="r1" Target="worksheets/sheet2.xml"/></Relationships>`)
	write("xl/sharedStrings.xml", `<sst><si><t>交易日期</t></si><si><r><t>交易</t></r><r><t>金额</t></r></si></sst>`)
	write("xl/worksheets/sheet2.xml", `<worksheet><sheetData>
	<row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="D2" t="inlineStr"><is><t>摘要</t></is></c></row>
	<row r="4"><c r="A4"><v>46374.725</v></c><c r="C4">`+formula+`<v>-12.34</v></c><c r="D4" t="inlineStr"><is><t>超市</t></is></c></row>
	</sheetData></worksheet>`)
	if large {
		write("extra", strings.Repeat("x", bankXMLLimit+1))
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestBankExcelDateSparseAndFormula(t *testing.T) {
	r, err := parseBankSample(bankWorkbook(t, "", false), nil)
	if err != nil || len(r.Lines) != 1 || r.Lines[0].OccurredOn != "2026-12-18" || r.Lines[0].LineNo != 4 || r.Lines[0].Amount != 1234 || r.Lines[0].Remark != "超市" {
		t.Fatal(r, err)
	}
	if _, err = parseBankSample(bankWorkbook(t, "<f>1+1</f>", false), nil); err == nil || !strings.Contains(err.Error(), "公式") {
		t.Fatal(err)
	}
	if _, err = parseBankSample(bankWorkbook(t, "", true), nil); err != bankWorkbookLimit {
		t.Fatal(err)
	}
}

func TestBankRejectInvalid(t *testing.T) {
	for name, data := range map[string]string{
		"direction": "日期,金额,方向\n2026-12-18,1.00,其他",
		"date":      "日期,金额\n2026-02-29,1.00",
		"money":     "日期,金额\n2026-12-18,1.005",
		"zero":      "日期,金额\n2026-12-18,0",
		"overflow":  "日期,金额\n2026-12-18,90071992547409.92",
		"ambiguous": "日期,收入,支出\n2026-12-18,1,1",
		"formula":   "日期,金额,摘要\n2026-12-18,1,=SUM(A1)",
		"rows":      "日期,金额\n" + strings.Repeat("2026-12-18,1\n", bankMaxRows+1),
		"columns":   "日期,金额," + strings.Repeat("a,", 65) + "\n2026-12-18,1",
		"size":      strings.Repeat("x", bankMaxBytes+1),
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := parseBankSample([]byte(data), nil); err == nil {
				t.Fatal("accepted")
			}
		})
	}
}

func TestBankStrongMatchBeforeFallback(t *testing.T) {
	entry := bankEntry{Type: "expense", OccurredOn: "2026-12-18", Amount: 1850}
	first, second := entry, entry
	first.Remark, second.Reference = "咖啡", "WX1"
	r := bankReport{Lines: []bankLine{{bankEntry: entry}, {bankEntry: first}, {bankEntry: second}},
		Transactions: []bankTx{{bankEntry: second, ID: 1}, {bankEntry: first, ID: 2}, {bankEntry: entry, ID: 3}}}
	r.match(nil)
	if r.Lines[0].Recommendation != 3 || r.Lines[1].Recommendation != 2 || r.Lines[2].Recommendation != 1 {
		t.Fatal(r.Lines)
	}
}
