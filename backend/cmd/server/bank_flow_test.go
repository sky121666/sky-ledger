package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"
)

const bankCSVHead = "交易日期,收支方向,金额,摘要,交易流水号\n"

func bankRequestFor(s string, closing int) object {
	return object{"account_id": 1, "content": base64.StdEncoding.EncodeToString([]byte(s)), "closing_cents": closing,
		"start_on": "2026-12-01", "end_on": "2026-12-31"}
}

func bankRow(r object, i int) object { return r["lines"].([]any)[i].(object) }

func previewBank(f *fixture, b object, actions ...any) object {
	f.t.Helper()
	delete(b, "preview_token")
	delete(b, "decisions")
	p := f.request("POST", "/bank/preview", b, 200, "")
	b["preview_token"] = p["preview_token"]
	list := []object{}
	for i, a := range actions {
		d := object{"line_no": bankRow(p, i)["line_no"], "action": a}
		if _, ok := a.(string); !ok {
			d["action"], d["transaction_id"] = "link", a
		}
		list = append(list, d)
	}
	b["decisions"] = list
	return p
}

func TestBankWeChatManualReuploadAndRelease(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	f.account("bank", 10000)
	w := wechatBill("储蓄卡", "WX01")
	w["auto_match_account"] = false
	previewCSV(f, w)
	wx := csvRow(f.request("POST", importPath, w, 200, ""), 0)["transaction_id"]
	manual := tx("expense", 1850, "2026-12-18")
	manual["remark"] = "咖啡店"
	manualID := f.create("/transactions", manual)["id"]
	f.create("/transactions", tx("expense", 100, "2026-12-17"))
	f.create("/transactions", tx("income", 200, "2027-01-01"))
	other := tx("expense", 1200, "2026-12-19")
	other["account_id"] = 2
	f.create("/transactions", other)
	statement := bankCSVHead + "2026-12-18,消费,18.50,咖啡店,B1\n2026-12-18,支出,18.50,微信支付,WX01\n2026-12-19,支出,12.00,书店,B3\n2026-12-19,支出,12.00,书店,B3"
	b := bankRequestFor(statement, 5100)
	p := previewBank(f, b, manualID, wx, "create", "ignore")
	eq(t, bankRow(p, 0)["recommended_id"], manualID)
	eq(t, bankRow(p, 1)["recommended_id"], wx)
	eq(t, bankRow(p, 2)["status"], "missing")
	eq(t, bankRow(p, 3)["locked"], true)
	eq(t, p["ledger_cents"], 6200)
	eq(t, p["difference_cents"], -1100)
	eq(t, len(p["transactions"].([]any)), 3)
	eq(t, p["transactions"].([]any)[0].(object)["status"], "extra")
	eq(t, f.get("/bank/reports")["total"], 0)
	b["decisions"].([]object)[0]["transaction_id"] = wx
	f.request("POST", "/bank/confirm", b, 409, "")
	b["decisions"].([]object)[0]["transaction_id"] = manualID
	res := f.request("POST", "/bank/confirm", b, 200, "")
	eq(t, res["imported"], 1)
	eq(t, res["ledger_cents"], 5000)
	eq(t, res["difference_cents"], 100)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 5200)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 8800)
	f.request("POST", "/bank/confirm", b, 409, "")
	path := fmt.Sprintf("/bank/reports/%v", res["id"])
	eq(t, f.get(path), res)
	eq(t, f.get("/bank/reports?account_id=1")["total"], 1)
	p = previewBank(f, b, "ignore", "ignore", "create", "ignore")
	eq(t, bankRow(p, 2)["prior_report_id"], res["id"])
	f.request("POST", "/bank/confirm", b, 409, "")
	b["decisions"].([]object)[2]["action"] = "ignore"
	eq(t, f.request("POST", "/bank/confirm", b, 200, "")["imported"], 0)
	eq(t, f.get("/transactions")["total"], 6)
	txPath := fmt.Sprintf("/transactions/%v", manualID)
	f.request("DELETE", txPath, nil, 409, "")
	manual["amount_cents"] = 2000
	f.request("PUT", txPath, manual, 409, "")
	release := object{"transaction_id": manualID}
	info := f.request("POST", path+"/unlink", release, 200, "")
	if bankRow(info, 0)["released_at"] == nil {
		t.Fatal("release not recorded")
	}
	f.request("POST", path+"/unlink", release, 409, "")
	f.request("DELETE", txPath, nil, 200, "")
	eq(t, bankRow(f.get(path), 0)["transaction_id"], manualID)
}

func TestBankCreditExcelRollbackAndRace(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 0)
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	file, err := w.Create("xl/worksheets/sheet1.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, err = file.Write([]byte(`<worksheet><sheetData>
	<row><c t="inlineStr"><is><t>交易日</t></is></c><c t="inlineStr"><is><t>交易金额</t></is></c></row>
	<row><c><v>46374</v></c><c><v>18.50</v></c></row>
	<row><c><v>46374</v></c><c><v>18.50</v></c></row>
	<row><c><v>46375</v></c><c><v>-50.00</v></c></row></sheetData></worksheet>`))
	if err != nil {
		t.Fatal(err)
	}
	if err = w.Close(); err != nil {
		t.Fatal(err)
	}
	b := bankRequestFor(buf.String(), 3700)
	b["positive_expense"] = true
	check := f.request("POST", "/bank/inspect", object{"content": b["content"]}, 200, "")
	eq(t, check["format"], "XLSX")
	eq(t, check["start_on"], "2026-12-18")
	p := previewBank(f, b, "create", "create", "create")
	eq(t, bankRow(p, 1)["status"], "duplicate")
	eq(t, bankRow(p, 1)["locked"], false)
	f.request("POST", "/bank/confirm", b, 400, "")
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, f.get("/accounts/logs")["total"], 0)
	eq(t, f.get("/bank/reports")["total"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 0)
	b["decisions"].([]object)[2]["action"] = "ignore"
	eq(t, twoImportWriters(f, "/bank/confirm", b), []int{200, 409})
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 3700)
	eq(t, f.get("/transactions")["total"], 2)
	eq(t, f.get("/bank/reports")["total"], 1)
	previewBank(f, b, "create", "create", "ignore")
	f.request("POST", "/bank/confirm", b, 409, "")
}

func TestBankStaleAndTamper(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	b := bankRequestFor("自定义日期,自定义金额,说明\n20261218,-10.50,早饭", 8950)
	b["columns"] = object{"date": 1, "amount": 2, "remark": 3}
	p := previewBank(f, b, "create")
	_, sig, _ := strings.Cut(Str(p["preview_token"]), ".")
	b["preview_token"] = "1." + sig
	f.request("POST", "/bank/confirm", b, 409, "")
	b["preview_token"] = p["preview_token"]
	b["closing_cents"] = 8900
	f.request("POST", "/bank/confirm", b, 409, "")
	b["closing_cents"] = 8950
	f.create("/transactions", tx("expense", 1050, "2026-12-18"))
	f.request("POST", "/bank/confirm", b, 409, "")
	eq(t, f.get("/transactions")["total"], 1)
	eq(t, f.get("/bank/reports")["total"], 0)
}

func TestBankAlipayTransferAndBackup(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	f.account("cash", 5000)
	ali := object{"csv_content": "交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号\n2026-12-18,餐饮,咖啡店,咖啡,支出,18.50,余额,交易成功,A012", "default_account_id": 1, "auto_match_account": false}
	previewCSV(f, ali)
	first := csvRow(f.request("POST", importPath, ali, 200, ""), 0)["transaction_id"]
	tr := tx("transfer", 500, "2026-12-19")
	tr["account_id"], tr["to_account_id"] = 2, 1
	second := f.create("/transactions", tr)["id"]
	b := bankRequestFor("日期,金额,流水号\n20261218,-18.50,A012\n20261219,+5,T02", 8650)
	p := previewBank(f, b, first, second)
	eq(t, bankRow(p, 0)["recommended_id"], first)
	eq(t, bankRow(p, 1)["recommended_id"], second)
	r := f.request("POST", "/bank/confirm", b, 200, "")
	eq(t, r["difference_cents"], 0)
	snap := f.get("/backup/export")
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get(fmt.Sprintf("/bank/reports/%v", r["id"])), r)
	report := snap["data"].(object)["bank_reports"].([]any)[0].(object)
	report["details"] = "{}"
	f.request("POST", "/backup/restore", snap, 400, "")
	eq(t, f.get("/bank/reports")["total"], 1)
}

func TestBankLinkedEditKeepsOmittedReference(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	body := tx("expense", 1200, "2026-12-10")
	body["external_ref"], body["external_source"] = "wx-12", "wechat"
	f.create("/transactions", body)
	b := bankRequestFor(bankCSVHead+"2026-12-10,支出,12.00,备注,wx-12", 8800)
	previewBank(f, b, 1)
	f.request("POST", "/bank/confirm", b, 200, "")
	body = tx("expense", 1200, "2026-12-10")
	body["remark"] = "修改备注"
	result := f.request("PUT", "/transactions/1", body, 200, "")
	eq(t, result["external_ref"], "wx-12")
	eq(t, result["external_source"], "wechat")
	body["external_source"] = "alipay"
	f.request("PUT", "/transactions/1", body, 409, "")
}
