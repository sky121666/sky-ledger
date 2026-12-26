package identity

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Profile struct {
	ID          int64  `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	CreatedAt   string `json:"created_at"`
}

type ColorTheme struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	SurfaceTint string `json:"surface_tint"`
	Accent      string `json:"accent"`
	Income      string `json:"income"`
	Expense     string `json:"expense"`
	Warn        string `json:"warn"`
	Chart       string `json:"chart"`
}

type Preferences struct {
	Theme              string      `json:"theme"`
	ColorMode          string      `json:"color_mode"`
	Accent             string      `json:"accent"`
	ColorTheme         *ColorTheme `json:"color_theme,omitempty"`
	BrandMode          string      `json:"brand_mode"`
	BrandTitle         string   `json:"brand_title"`
	BrandIcon          string   `json:"brand_icon"`
	NavMode            string   `json:"nav_mode"`
	RailCollapsed      bool     `json:"rail_collapsed"`
	HideAmounts        *bool    `json:"hide_amounts"`
	BentoWidgets       []string `json:"bento_widgets"`
	InventoryCardStyle string   `json:"inventory_card_style"`
	InventoryBgOpacity   int      `json:"inventory_bg_opacity"`
	PinnedTools          []string `json:"pinned_tools"`
	AIEnabled            *bool    `json:"ai_enabled"`
	AIAutoClassify       bool     `json:"ai_auto_classify"`
	AIAutoCreateCategory bool     `json:"ai_auto_create_category"`
	AIAutoCreateRules    bool     `json:"ai_auto_create_rules"`
}

type credentials struct {
	Username   string `json:"username"`
	Password   string `json:"password"`
	BrandTitle string `json:"brand_title"`
	DeviceName string `json:"device_name"`
	Platform   string `json:"platform"`
}

type passwordChange struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

var defaultPinnedTools = []string{"ask", "cards", "bank", "report"}

const validPinnedTools = "ask bank report templates recurring shopping cards liabilities sharing goals portfolio fx rules splits history books devices remote catalog webhooks notifications"

const defaults = `{"theme":"stone","color_mode":"system","accent":"emerald","brand_mode":"both","brand_title":"sky账本","brand_icon":"bento","nav_mode":"top","rail_collapsed":false,"hide_amounts":false,"bento_widgets":["budget","recent","spending","monthly_flow","net_worth","accounts"],"inventory_card_style":"ambient","inventory_bg_opacity":20,"pinned_tools":["ask","cards","bank","report"],"ai_enabled":true,"ai_auto_classify":false,"ai_auto_create_category":false,"ai_auto_create_rules":false}`

// DefaultPreferences returns an independent copy for each new identity or book.
func DefaultPreferences() Preferences {
	var p Preferences
	_ = json.Unmarshal([]byte(defaults), &p)
	return p
}

func Normalize(p *Preferences) {
	if strings.TrimSpace(p.BrandIcon) == "" {
		p.BrandIcon = "bento"
	}
	if p.InventoryCardStyle == "" {
		p.InventoryCardStyle = "ambient"
	}
	if p.InventoryBgOpacity == 0 {
		p.InventoryBgOpacity = 20
	}
	if p.PinnedTools == nil {
		p.PinnedTools = append([]string(nil), defaultPinnedTools...)
	}
	if p.AIEnabled == nil {
		v := true
		p.AIEnabled = &v
	}
}

func validateBrandIcon(s string) error {
	if s == "" {
		return nil
	}
	if strings.HasPrefix(s, "data:") {
		if len(s) > 32768 {
			return errs.Invalid()
		}
		for _, mime := range []string{"image/png", "image/webp", "image/jpeg"} {
			prefix := "data:" + mime + ";base64,"
			if strings.HasPrefix(s, prefix) {
				raw, err := base64.StdEncoding.DecodeString(s[len(prefix):])
				if err != nil || len(raw) == 0 || len(raw) > 24576 || http.DetectContentType(raw) != mime {
					return errs.Invalid()
				}
				return nil
			}
		}
		return errs.Invalid()
	}
	if len(s) > 32 {
		return errs.Invalid()
	}
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if !((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-') {
			return errs.Invalid()
		}
	}
	return nil
}

func validHex6(s string) bool {
	if len(s) != 7 || s[0] != '#' {
		return false
	}
	for i := 1; i < 7; i++ {
		ch := s[i]
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
			return false
		}
	}
	return true
}

func validAccent(s string) bool {
	return httpx.In(s, "emerald indigo mono") || validHex6(s)
}

func validateColorTheme(ct *ColorTheme) error {
	if ct == nil {
		return nil
	}
	if len(ct.ID) == 0 || len(ct.ID) > 32 {
		return errs.Invalid()
	}
	for i := 0; i < len(ct.ID); i++ {
		ch := ct.ID[i]
		if !((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-') {
			return errs.Invalid()
		}
	}
	name := strings.TrimSpace(ct.Name)
	if name == "" || utf8.RuneCountInString(name) > 24 {
		return errs.Invalid()
	}
	for _, hex := range []string{ct.SurfaceTint, ct.Accent, ct.Income, ct.Expense, ct.Warn, ct.Chart} {
		if !validHex6(hex) {
			return errs.Invalid()
		}
	}
	return nil
}

func Validate(p Preferences) error {
	if !httpx.In(p.Theme, "zinc stone") || !httpx.In(p.ColorMode, "dark light system") || !validAccent(p.Accent) || !httpx.In(p.BrandMode, "both icon text") || !httpx.In(p.NavMode, "top rail") || strings.TrimSpace(p.BrandTitle) == "" || utf8.RuneCountInString(p.BrandTitle) > 24 || p.HideAmounts == nil || p.BentoWidgets == nil {
		return errs.Invalid()
	}
	if err := validateColorTheme(p.ColorTheme); err != nil {
		return err
	}
	if err := validateBrandIcon(p.BrandIcon); err != nil {
		return err
	}
	if p.InventoryCardStyle != "" && !httpx.In(p.InventoryCardStyle, "ambient thumb cover") {
		return errs.Invalid()
	}
	if p.InventoryBgOpacity != 0 && (p.InventoryBgOpacity < 8 || p.InventoryBgOpacity > 34) {
		return errs.Invalid()
	}
	for _, v := range p.BentoWidgets {
		if !httpx.In(v, "monthly_flow budget spending recent net_worth accounts inventory_alerts liabilities_due savings_goals") {
			return errs.Invalid()
		}
	}
	if p.PinnedTools != nil {
		if len(p.PinnedTools) > 8 {
			return errs.Invalid()
		}
		seen := make(map[string]struct{}, len(p.PinnedTools))
		for _, v := range p.PinnedTools {
			if !httpx.In(v, validPinnedTools) {
				return errs.Invalid()
			}
			if _, dup := seen[v]; dup {
				return errs.Invalid()
			}
			seen[v] = struct{}{}
		}
	}
	return nil
}
