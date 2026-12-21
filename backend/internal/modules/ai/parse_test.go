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
