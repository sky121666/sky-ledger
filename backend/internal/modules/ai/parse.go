package ai

import (
	"encoding/json"
	"strings"
)

func extractMessageContent(raw any) string {
	switch v := raw.(type) {
	case string:
		return v
	case []any:
		var b strings.Builder
		for _, item := range v {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			typ, _ := m["type"].(string)
			switch strings.ToLower(strings.TrimSpace(typ)) {
			case "", "text", "output_text":
				if txt, ok := m["text"].(string); ok {
					b.WriteString(txt)
				}
			}
		}
		return b.String()
	default:
		return ""
	}
}

func findThinkOpen(lower string, from int) (int, int, bool) {
	const prefix = "<think"
	pos := from
	for pos < len(lower) {
		rel := strings.Index(lower[pos:], prefix)
		if rel < 0 {
			return 0, 0, false
		}
		start := pos + rel
		after := start + len(prefix)
		if after >= len(lower) {
			return 0, 0, false
		}
		ch := lower[after]
		if ch == '>' {
			return start, after, true
		}
		if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' {
			gt := strings.IndexByte(lower[after:], '>')
			if gt < 0 {
				return 0, 0, false
			}
			return start, after + gt, true
		}
		pos = after
	}
	return 0, 0, false
}

func stripThinking(s string) string {
	const closeTag = "</think>"
	out := s
	offset := 0
	for offset < len(out) {
		lower := strings.ToLower(out)
		start, gt, ok := findThinkOpen(lower, offset)
		if !ok {
			break
		}
		contentStart := gt + 1
		if rel := strings.Index(lower[contentStart:], closeTag); rel >= 0 {
			end := contentStart + rel + len(closeTag)
			out = out[:start] + out[end:]
			offset = start
			continue
		}
		out = out[:start] + out[contentStart:]
		offset = start
	}
	return out
}

func extractCodeFence(s string) (string, bool) {
	const fence = "```"
	start := strings.Index(s, fence)
	if start < 0 {
		return "", false
	}
	bodyStart := start + len(fence)
	endRel := strings.Index(s[bodyStart:], fence)
	if endRel < 0 {
		return "", false
	}
	inner := s[bodyStart : bodyStart+endRel]
	if nl := strings.IndexByte(inner, '\n'); nl >= 0 {
		first := strings.TrimSpace(inner[:nl])
		if strings.EqualFold(first, "json") || first == "" {
			inner = inner[nl+1:]
		}
	} else if strings.HasPrefix(strings.ToLower(strings.TrimLeft(inner, " \t")), "json") {
		trimmed := strings.TrimLeft(inner, " \t")
		inner = trimmed[4:]
	}
	inner = strings.TrimSpace(inner)
	if !strings.ContainsAny(inner, "{[") {
		return "", false
	}
	return inner, true
}

func extractBalancedJSON(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] != '{' && s[i] != '[' {
			continue
		}
		stack := make([]byte, 0, 8)
		inString := false
		escaped := false
		for j := i; j < len(s); j++ {
			ch := s[j]
			if inString {
				if escaped {
					escaped = false
				} else if ch == '\\' {
					escaped = true
				} else if ch == '"' {
					inString = false
				}
				continue
			}
			switch ch {
			case '"':
				inString = true
			case '{':
				stack = append(stack, '}')
			case '[':
				stack = append(stack, ']')
			case '}', ']':
				if len(stack) == 0 || stack[len(stack)-1] != ch {
					j = len(s)
					break
				}
				stack = stack[:len(stack)-1]
				if len(stack) == 0 {
					candidate := s[i : j+1]
					if json.Valid([]byte(candidate)) {
						return candidate
					}
					j = len(s)
				}
			}
		}
	}
	return s
}

func cleanJSONResponse(raw string) string {
	s := strings.TrimSpace(stripThinking(raw))
	if inner, ok := extractCodeFence(s); ok {
		s = inner
	}
	if s != "" && (s[0] == '{' || s[0] == '[') && json.Valid([]byte(s)) {
		return s
	}
	return extractBalancedJSON(s)
}
