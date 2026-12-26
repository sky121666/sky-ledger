package ai

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const themeGenTimeout = 20 * time.Second

type themeGenerateRequest struct {
	Prompt    string `json:"prompt"`
	ColorMode string `json:"color_mode"`
}

type ThemePalette struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	SurfaceTint string `json:"surface_tint"`
	Accent      string `json:"accent"`
	Income      string `json:"income"`
	Expense     string `json:"expense"`
	Warn        string `json:"warn"`
	Chart       string `json:"chart"`
}

type ThemeGenerateResponse struct {
	Source    string       `json:"source"`
	Theme     ThemePalette `json:"theme"`
	Rationale string       `json:"rationale"`
	Message   string       `json:"message,omitempty"`
}

type aiThemePayload struct {
	Name        string `json:"name"`
	Rationale   string `json:"rationale"`
	SurfaceTint string `json:"surface_tint"`
	Accent      string `json:"accent"`
	Income      string `json:"income"`
	Expense     string `json:"expense"`
	Warn        string `json:"warn"`
	Chart       string `json:"chart"`
}

func generateTheme(c *httpx.C) (any, error) {
	req, err := httpx.Bind[themeGenerateRequest](c)
	if err != nil {
		return nil, err
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" || utf8.RuneCountInString(prompt) > 200 {
		return nil, errs.BadRequest("请输入 1~200 字的主题风格描述")
	}
	enabled, err := isAIEnabled(c.Q)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, errs.BadRequest("AI 功能已在设置中关闭")
	}

	localRes := buildLocalTheme(prompt)
	rows, err := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
	if err != nil || len(rows) == 0 {
		localRes.Message = "未配置默认 AI 服务，已按风格关键词在本地生成协调配色"
		return localRes, nil
	}
	r := rows[0]
	if !r.AllowDataUpload {
		localRes.Message = "当前 AI 服务未开启数据上传授权，已按风格关键词在本地生成协调配色"
		return localRes, nil
	}
	if decryptProvider(c.Q, &r) != nil {
		localRes.Message = "AI 服务凭据不可用，已按风格关键词在本地生成协调配色"
		return localRes, nil
	}
	raw, errMsg, ok := callWithTimeout(c, r, quick{}, buildThemePrompt(prompt, req.ColorMode), themeGenTimeout)
	if !ok {
		if errMsg != "" {
			localRes.Message = "远程 AI 暂不可用（" + errMsg + "），已自动回退本地生成"
		} else {
			localRes.Message = "远程 AI 暂不可用，已自动回退本地生成"
		}
		return localRes, nil
	}
	parsed, ok := parseAITheme(raw, prompt)
	if !ok {
		localRes.Message = "AI 返回格式不完整，已自动回退本地生成"
		return localRes, nil
	}
	return parsed, nil
}

func buildThemePrompt(prompt, mode string) string {
	modeHint := "同时兼顾浅色与深色模式"
	switch mode {
	case "dark":
		modeHint = "偏重深色模式高级质感，同时兼容浅色模式"
	case "light":
		modeHint = "偏重浅色模式温润通透感，同时兼容深色模式"
	}
	return fmt.Sprintf(
		"你是资深金融科技产品色彩总监，为个人记账软件设计一套克制、高级、组件色彩统一协调的颜色主题。\n"+
			"用户风格需求：%q\n模式偏好：%s。\n"+
			"请严格只返回一个 JSON 对象，不要包含任何 Markdown 或额外文字，字段如下：\n"+
			"{\"name\":\"4到8字中文主题名\",\"rationale\":\"不超过40字的配色灵感说明\",\"surface_tint\":\"#rrggbb(用于微调页面/卡片中性底色的低饱和基调色)\",\"accent\":\"#rrggbb(主按钮与高亮强调色)\",\"income\":\"#rrggbb(收入/正向金额色，需清晰易读)\",\"expense\":\"#rrggbb(支出/警示金额色，与收入有明确区分)\",\"warn\":\"#rrggbb(预算临近/提醒色)\",\"chart\":\"#rrggbb(趋势图/主线条色)\"}\n"+
			"要求：所有色值必须是 6 位小写十六进制 #rrggbb，禁止刺眼荧光色，整体高级和谐。",
		prompt, modeHint,
	)
}

func normalizeHex6(raw string) (string, bool) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if len(s) != 7 || s[0] != '#' {
		return "", false
	}
	for i := 1; i < 7; i++ {
		ch := s[i]
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
			return "", false
		}
	}
	return s, true
}

func trimRunes(s string, max int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

func parseAITheme(raw, prompt string) (ThemeGenerateResponse, bool) {
	cleaned := strings.TrimSpace(raw)
	start := strings.IndexByte(cleaned, '{')
	end := strings.LastIndexByte(cleaned, '}')
	if start < 0 || end <= start {
		return ThemeGenerateResponse{}, false
	}
	var payload aiThemePayload
	if err := json.Unmarshal([]byte(cleaned[start:end+1]), &payload); err != nil {
		return ThemeGenerateResponse{}, false
	}
	st, ok1 := normalizeHex6(payload.SurfaceTint)
	ac, ok2 := normalizeHex6(payload.Accent)
	in, ok3 := normalizeHex6(payload.Income)
	ex, ok4 := normalizeHex6(payload.Expense)
	wa, ok5 := normalizeHex6(payload.Warn)
	ch, ok6 := normalizeHex6(payload.Chart)
	if !(ok1 && ok2 && ok3 && ok4 && ok5 && ok6) {
		return ThemeGenerateResponse{}, false
	}
	name := trimRunes(payload.Name, 24)
	if name == "" {
		name = trimRunes(prompt, 12)
	}
	rationale := trimRunes(payload.Rationale, 80)
	if rationale == "" {
		rationale = "根据你的风格描述定制的协调语义色板"
	}
	return ThemeGenerateResponse{
		Source: "ai",
		Theme: ThemePalette{
			ID:          "ai",
			Name:        name,
			SurfaceTint: st,
			Accent:      ac,
			Income:      in,
			Expense:     ex,
			Warn:        wa,
			Chart:       ch,
		},
		Rationale: rationale,
	}, true
}

type localThemeRule struct {
	keywords  []string
	theme     ThemePalette
	rationale string
}

var localThemeRules = []localThemeRule{
	{
		keywords:  []string{"咖啡", "燕麦", "手账", "纸", "拿铁", "焦糖", "温暖", "暖色", "秋", "奶茶"},
		theme:     ThemePalette{ID: "ai", Name: "焦糖燕麦手账", SurfaceTint: "#d6c5b3", Accent: "#9c5a32", Income: "#2f7d5b", Expense: "#c2443b", Warn: "#c9821f", Chart: "#635347"},
		rationale: "温润燕麦纸感底色搭配陶土焦糖主色，柔和耐看。",
	},
	{
		keywords:  []string{"抹茶", "森林", "竹", "京都", "绿", "植物", "自然", "草", "森"},
		theme:     ThemePalette{ID: "ai", Name: "京都抹茶书房", SurfaceTint: "#a6b89e", Accent: "#3d6b4f", Income: "#1b8759", Expense: "#c6503a", Warn: "#c68b23", Chart: "#425e4f"},
		rationale: "低饱和青竹宣纸底色与苔藓绿主色，清爽护眼。",
	},
	{
		keywords:  []string{"黑金", "私行", "奢华", "金", "琥珀", "高端", "商务", "爵士"},
		theme:     ThemePalette{ID: "ai", Name: "午夜私行黑金", SurfaceTint: "#b5a48b", Accent: "#b08238", Income: "#228b68", Expense: "#b84056", Warn: "#d4922a", Chart: "#705e47"},
		rationale: "暖曜石质感叠加香槟古金主色，克制沉稳。",
	},
	{
		keywords:  []string{"海", "蓝", "北欧", "极光", "冰", "雪", "科技", "冷静", "星空", "夜"},
		theme:     ThemePalette{ID: "ai", Name: "北境深海极光", SurfaceTint: "#94a9c4", Accent: "#2563eb", Income: "#0f8a6c", Expense: "#d9465f", Warn: "#d97706", Chart: "#3b5998"},
		rationale: "冷雾蓝灰表面配合深海钴蓝，逻辑清晰理性。",
	},
	{
		keywords:  []string{"樱", "粉", "玫瑰", "温柔", "少女", "霞", "花", "浪漫"},
		theme:     ThemePalette{ID: "ai", Name: "暮樱丝绒霞光", SurfaceTint: "#cbb3be", Accent: "#b83b6f", Income: "#1f8a70", Expense: "#d43f5e", Warn: "#d47a2a", Chart: "#6f4e7c"},
		rationale: "柔雾玫瑰灰底色搭配低饱和莓果红，温雅不艳俗。",
	},
	{
		keywords:  []string{"紫", "薰衣草", "赛博", "霓虹", "梦", "迷幻", "电音"},
		theme:     ThemePalette{ID: "ai", Name: "暮雾薰衣草", SurfaceTint: "#aea6c7", Accent: "#6d4cc2", Income: "#1c8c73", Expense: "#cf4669", Warn: "#d48426", Chart: "#5d4f8a"},
		rationale: "微醺烟紫基调配清透蓝紫主色，层次丰富不刺眼。",
	},
	{
		keywords:  []string{"极简", "水墨", "黑白", "灰", "包豪斯", "冷淡", "素"},
		theme:     ThemePalette{ID: "ai", Name: "极简宣纸水墨", SurfaceTint: "#a1a1aa", Accent: "#27272a", Income: "#3f6258", Expense: "#b91c1c", Warn: "#a16207", Chart: "#52525b"},
		rationale: "宣纸冷灰与墨色主调，仅在关键收支处保留克制色彩。",
	},
}

func buildLocalTheme(prompt string) ThemeGenerateResponse {
	lower := strings.ToLower(prompt)
	for _, rule := range localThemeRules {
		for _, kw := range rule.keywords {
			if strings.Contains(lower, kw) {
				return ThemeGenerateResponse{
					Source:    "local",
					Theme:     rule.theme,
					Rationale: rule.rationale,
				}
			}
		}
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(lower))
	hue := float64(h.Sum32() % 360)
	name := trimRunes(prompt, 10) + "·定制"
	return ThemeGenerateResponse{
		Source: "local",
		Theme: ThemePalette{
			ID:          "ai",
			Name:        trimRunes(name, 24),
			SurfaceTint: hslToHex(hue, 0.18, 0.68),
			Accent:      hslToHex(hue, 0.56, 0.44),
			Income:      hslToHex(math.Mod(155+hue*0.05, 360), 0.62, 0.36),
			Expense:     hslToHex(math.Mod(350+hue*0.04, 360), 0.60, 0.48),
			Warn:        "#c9821f",
			Chart:       hslToHex(hue, 0.24, 0.38),
		},
		Rationale: "已根据描述生成低饱和协调语义色板，可继续微调各模块颜色。",
	}
}

func hslToHex(h, s, l float64) string {
	c := (1 - math.Abs(2*l-1)) * s
	x := c * (1 - math.Abs(math.Mod(h/60, 2)-1))
	m := l - c/2
	var r, g, b float64
	switch {
	case h < 60:
		r, g, b = c, x, 0
	case h < 120:
		r, g, b = x, c, 0
	case h < 180:
		r, g, b = 0, c, x
	case h < 240:
		r, g, b = 0, x, c
	case h < 300:
		r, g, b = x, 0, c
	default:
		r, g, b = c, 0, x
	}
	toByte := func(v float64) int {
		n := int(math.Round((v + m) * 255))
		if n < 0 {
			return 0
		}
		if n > 255 {
			return 255
		}
		return n
	}
	return fmt.Sprintf("#%02x%02x%02x", toByte(r), toByte(g), toByte(b))
}
