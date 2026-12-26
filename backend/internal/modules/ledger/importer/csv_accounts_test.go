package importer

import "testing"

func TestResolveBillAccountSubWalletsAndCards(t *testing.T) {
	accs := []billAcc{
		{ID: 1, Name: "支付宝", Type: "wallet"},
		{ID: 2, Name: "余额宝", Type: "wallet"},
		{ID: 3, Name: "花呗", Type: "credit"},
		{ID: 4, Name: "微信零钱", Type: "wallet"},
		{ID: 5, Name: "零钱通", Type: "investment"},
		{ID: 6, Name: "微信分付", Type: "credit"},
		{ID: 7, Name: "招行信用卡", Type: "credit", Note: "尾号8899"},
		{ID: 8, Name: "招行储蓄卡", Type: "bank", Note: "尾号1234"},
		{ID: 9, Name: "美团月付", Type: "credit"},
	}

	cases := []struct {
		name      string
		source    string
		payMethod string
		wantID    int64
		wantMatch string
	}{
		{"余额宝独立匹配", "alipay", "余额宝", 2, "auto"},
		{"支付宝账户余额独立匹配", "alipay", "账户余额", 1, "auto"},
		{"支付宝余额独立匹配", "alipay", "余额", 1, "auto"},
		{"花呗独立匹配", "alipay", "花呗", 3, "auto"},
		{"零钱通独立匹配", "wechat", "零钱通", 5, "auto"},
		{"微信零钱独立匹配", "wechat", "零钱", 4, "auto"},
		{"微信分付独立匹配", "wechat", "分付", 6, "auto"},
		{"美团月付独立匹配", "alipay", "美团月付", 9, "auto"},
		{"支付宝走信用卡路由到卡", "alipay", "招商银行信用卡(8899)", 7, "auto"},
		{"微信走储蓄卡路由到卡", "wechat", "招商银行储蓄卡(1234)", 8, "auto"},
		{"余额宝组合支付取主支付源", "alipay", "余额宝&红包", 2, "auto"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			id, match := resolveBillAccount(accs, tc.source, tc.payMethod, 1)
			if id != tc.wantID || match != tc.wantMatch {
				t.Fatalf("resolveBillAccount(%q, %q) = (%d, %q), want (%d, %q)",
					tc.source, tc.payMethod, id, match, tc.wantID, tc.wantMatch)
			}
		})
	}
}
