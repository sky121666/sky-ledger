package bank

import (
	"testing"

	"sky-ledger/internal/modules/accounts"
)

func TestDetectWechatAndAlipayPaymentMethods(t *testing.T) {
	wechatCSV := "微信支付账单明细\n交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号\n2026-12-18 09:00:00,商户消费,星巴克,拿铁,支出,¥32.00,零钱,支付成功,WX001\n2026-12-18 12:00:00,商户消费,盒马,午餐,支出,¥58.50,招行信用卡(1234),支付成功,WX002\n"
	r, err := parseBankSample([]byte(wechatCSV), nil)
	if err != nil {
		t.Fatal(err)
	}
	if r.PaymentChannel != "wechat" || len(r.Lines) != 2 {
		t.Fatalf("unexpected wechat report: channel=%q lines=%d", r.PaymentChannel, len(r.Lines))
	}
	if r.Lines[0].PaymentMethod != "零钱" || r.Lines[0].PaymentChannel != "wechat" {
		t.Fatalf("line 0 mismatch: %+v", r.Lines[0])
	}
	if r.Lines[1].PaymentMethod != "招行信用卡(1234)" {
		t.Fatalf("line 1 mismatch: %+v", r.Lines[1])
	}

	alipayCSV := "支付宝交易记录明细查询\n交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号\n2026-12-18 10:00:00,餐饮美食,瑞幸,美式,支出,15.00,花呗,交易成功,ALI001\n2026-12-18 14:00:00,日用百货,超市,纸巾,支出,20.00,余额宝,交易成功,ALI002\n"
	r2, err := parseBankSample([]byte(alipayCSV), nil)
	if err != nil {
		t.Fatal(err)
	}
	if r2.PaymentChannel != "alipay" || len(r2.Lines) != 2 {
		t.Fatalf("unexpected alipay report: channel=%q lines=%d", r2.PaymentChannel, len(r2.Lines))
	}
	if r2.Lines[0].PaymentMethod != "花呗" || r2.Lines[1].PaymentMethod != "余额宝" {
		t.Fatalf("alipay lines mismatch: %+v", r2.Lines)
	}
}

func TestMatchPaymentAccount(t *testing.T) {
	list := []accounts.Account{
		{ID: 1, Name: "微信零钱", Type: "wallet"},
		{ID: 2, Name: "零钱通", Type: "wallet"},
		{ID: 3, Name: "余额宝", Type: "wallet"},
		{ID: 4, Name: "花呗", Type: "credit"},
		{ID: 5, Name: "招商银行储蓄卡", Type: "bank"},
		{ID: 6, Name: "招行信用卡 1234", Type: "credit"},
		{ID: 7, Name: "工行储蓄卡(5678)", Type: "bank"},
	}
	cases := []struct {
		method string
		want   int64
	}{
		{"零钱", 1},
		{"零钱通", 2},
		{"余额宝", 3},
		{"花呗", 4},
		{"招行信用卡(1234)", 6},
		{"招商银行信用卡（1234）", 6},
		{"工商银行储蓄卡(5678)", 7},
		{"未知渠道", 99},
	}
	for _, tc := range cases {
		if got := matchPaymentAccount(tc.method, list, 99); got != tc.want {
			t.Errorf("matchPaymentAccount(%q) = %d, want %d", tc.method, got, tc.want)
		}
	}
}
