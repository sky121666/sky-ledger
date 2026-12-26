package ai

import "testing"

func TestExtractMessageContent(t *testing.T) {
	if got := extractMessageContent("plain text"); got != "plain text" {
		t.Fatalf("expected plain text, got %q", got)
	}
	parts := []any{
		map[string]any{"type": "thinking", "text": `{"fake":1}`},
		map[string]any{"type": "reasoning", "text": "internal"},
		map[string]any{"type": "text", "text": `{"type":"expense",`},
		map[string]any{"type": "output_text", "text": `"amount_cents":1690}`},
		map[string]any{"text": "!"},
	}
	want := `{"type":"expense","amount_cents":1690}!`
	if got := extractMessageContent(parts); got != want {
		t.Fatalf("want %q, got %q", want, got)
	}
	if got := extractMessageContent(123); got != "" {
		t.Fatalf("expected empty string for unsupported type, got %q", got)
	}
}

func TestCleanJSONResponse(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{
			name: "think block containing braces",
			raw:  "<think>{\"fake\":1,\"nested\":[2,3]}</think>\n{\"type\":\"expense\",\"amount_cents\":1690,\"occurred_on\":\"2026-12-21\"}",
			want: `{"type":"expense","amount_cents":1690,"occurred_on":"2026-12-21"}`,
		},
		{
			name: "think block with attributes uppercase and unclosed",
			raw:  "<THINK mode=\"fast\">{\"type\":\"income\"}</think>说明\n<think>{\"type\":\"expense\",\"amount_cents\":500,\"occurred_on\":\"2026-12-21\"}",
			want: `{"type":"expense","amount_cents":500,"occurred_on":"2026-12-21"}`,
		},
		{
			name: "markdown object fence with surrounding prose",
			raw:  "已为你提取账单如下：\n```json\n{\"type\":\"expense\",\"amount_cents\":2850,\"remark\":\"麻辣烫\"}\n```\n以上结果请核对。",
			want: `{"type":"expense","amount_cents":2850,"remark":"麻辣烫"}`,
		},
		{
			name: "markdown array fence with surrounding prose",
			raw:  "分类结果：\n```JSON\n[{\"row_key\":\"wx-1\",\"category_id\":1,\"confidence\":0.92}]\n```\n完成。",
			want: `[{"row_key":"wx-1","category_id":1,"confidence":0.92}]`,
		},
		{
			name: "balanced json with quoted braces in prose",
			raw:  "结果：{\"type\":\"expense\",\"amount_cents\":100,\"remark\":\"a}b[c\"}，谢谢",
			want: `{"type":"expense","amount_cents":100,"remark":"a}b[c"}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := cleanJSONResponse(tc.raw); got != tc.want {
				t.Fatalf("want %q, got %q", tc.want, got)
			}
		})
	}
}

func TestParseYuanToCents(t *testing.T) {
	for raw, want := range map[string]int64{
		`"¥32.50"`:             3250,
		`"¥ 32.50"`:            3250,
		"0.29":                 29,
		`" ￥1,000.1 "`:         100010,
		`"1,000.10"`:           100010,
		`"1,2,3"`:              0,
		`"12,34.56"`:           0,
		`"1 2.30"`:             0,
		"92233720368547758.07": 9223372036854775807,
		"92233720368547758.08": 0,
		"1e2":                  0,
		"-5":                   0,
		"0":                    0,
		"1.123":                0,
	} {
		got, ok := parseYuanToCents([]byte(raw))
		if got != want || ok != (want > 0) {
			t.Errorf("%s: %d %v", raw, got, ok)
		}
	}
}

func TestParseReceiptWhitelist(t *testing.T) {
	cats := []catOption{{ID: 1, Type: "income", Name: "工资"}}
	accs := []accOption{{ID: 2, Name: "现金", Type: "cash"}, {ID: 3, Name: "微信", Type: "wallet"}}
	d := Draft{Type: "income", SuggestedCategoryID: &cats[0].ID, SuggestedCategoryName: "工资"}
	for _, typ := range []string{"expense", "transfer"} {
		raw := `{"type":"` + typ + `","amount_yuan":0.29,"occurred_on":"2026-02-30","category_id":1,"account_id":2,"account_name":"微信","tags":["1234567890123456789012345","1","2","3","4","5","6"]}`
		if !applyAIDraft(raw, &d, cats, accs, "2026-12-21", true) || d.AmountCents != 29 || d.OccurredOn != "2026-12-21" || d.SuggestedCategoryID != nil || d.SuggestedAccountName != "现金" || len(d.SuggestedTags) != 3 || d.SuggestedTags[0] != "1" || d.SuggestedTags[1] != "2" || d.SuggestedTags[2] != "3" {
			t.Fatal(d)
		}
	}
}

func TestMatchLocalAccountFundingSource(t *testing.T) {
	singleCredit := []accOption{
		{ID: 1, Name: "招行储蓄卡", Type: "bank"},
		{ID: 2, Name: "支付宝", Type: "wallet"},
		{ID: 3, Name: "招行信用卡", Type: "credit"},
	}
	id, name := matchLocalAccount("买了一杯咖啡，用的美团，在支付宝支付，支付方式的信用卡，花了16", singleCredit)
	if id == nil || *id != 3 || name != "招行信用卡" {
		t.Fatalf("want 招行信用卡(3), got %v %q", id, name)
	}

	multiCredit := append(singleCredit, accOption{ID: 4, Name: "浦发信用卡", Type: "credit"})
	id, name = matchLocalAccount("美团点咖啡，支付宝选的信用卡付了16", multiCredit)
	if id != nil || name != "" {
		t.Fatalf("ambiguous credit card should stay empty instead of falling back to Alipay, got %v %q", id, name)
	}

	id, name = matchLocalAccount("支付宝余额买咖啡16", singleCredit)
	if id == nil || *id != 2 || name != "支付宝" {
		t.Fatalf("want 支付宝(2), got %v %q", id, name)
	}

	subWallets := append(singleCredit,
		accOption{ID: 5, Name: "余额宝", Type: "wallet"},
		accOption{ID: 6, Name: "微信零钱", Type: "wallet"},
		accOption{ID: 7, Name: "零钱通", Type: "investment"},
		accOption{ID: 8, Name: "花呗", Type: "credit"},
	)
	for text, wantID := range map[string]int64{
		"支付宝余额宝买了咖啡 16": 5,
		"微信零钱通付了打车 28":  7,
		"支付宝花呗买书 45":    8,
		"微信零钱买了早饭 12":   6,
	} {
		gotID, gotName := matchLocalAccount(text, subWallets)
		if gotID == nil || *gotID != wantID {
			t.Fatalf("%q: want %d, got %v %q", text, wantID, gotID, gotName)
		}
	}
}
