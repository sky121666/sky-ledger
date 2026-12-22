package ai

import (
	"strings"
	"testing"
)

func TestCategoryProviderSeesOnlyTemporaryKeysAndRedactedText(t *testing.T) {
	items := []categoryItem{
		{RowKey: "WX-PRIVATE", Text: "咖啡店 · WX-PRIVATE · 招商银行储蓄卡(4242)"},
		{RowKey: "202612220001", Text: "早餐 · 订单号：ABC-98765 · １３８００１３８０００ · me@example.org"},
		{RowKey: "no-remark", Text: "零钱 · 支付宝 · 微信支付 · 模拟卡（4242）"},
	}
	modelItems := providerItems(items)
	prompt := categoryPrompt("expense", modelItems, []choice{{ID: 1, Name: "餐饮"}})
	for _, forbidden := range []string{"WX-PRIVATE", "202612220001", "no-remark", "招商", "4242", "零钱", "模拟卡", "微信支付", "支付宝", "ABC", "98765", "１３８", "example.org"} {
		if strings.Contains(prompt, forbidden) {
			t.Errorf("sensitive token %q leaked to model", forbidden)
		}
	}
	for _, keep := range []string{"咖啡店", "早餐", "无描述", "餐饮", "row-1", "row-2", "row-3"} {
		if !strings.Contains(prompt, keep) {
			t.Errorf("expected %q in prompt", keep)
		}
	}
	if items[0].RowKey != "WX-PRIVATE" {
		t.Fatal("client keys were overwritten")
	}
}
