package webhooks

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/errs"
)

const tokenPrefix = "sky_wh_"

type Token struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	TokenPreview     string `json:"token_preview"`
	DefaultAccountID int64  `json:"default_account_id"`
	Enabled          bool   `json:"enabled"`
	LastUsedAt       string `json:"last_used_at"`
	UseCount         int64  `json:"use_count"`
	CreatedAt        string `json:"created_at"`
}

type CreateTokenInput struct {
	Name             string `json:"name"`
	DefaultAccountID int64  `json:"default_account_id"`
}

type PatchTokenInput struct {
	Name             *string `json:"name"`
	DefaultAccountID *int64  `json:"default_account_id"`
	Enabled          *bool   `json:"enabled"`
}

type QuickRecordInput struct {
	Text           string   `json:"text"`
	ImageBase64    string   `json:"image_base64"`
	MimeType       string   `json:"mime_type"`
	Type           string   `json:"type"`
	AmountCents    int64    `json:"amount_cents"`
	Amount         string   `json:"amount"`
	AccountID      *int64   `json:"account_id"`
	AccountName    string   `json:"account_name"`
	ToAccountID    *int64   `json:"to_account_id"`
	CategoryID     *int64   `json:"category_id"`
	CategoryName   string   `json:"category_name"`
	OccurredOn     string   `json:"occurred_on"`
	Remark         string   `json:"remark"`
	Tags           []string `json:"tags"`
	ClientKey      string   `json:"client_key"`
	ExternalSource string   `json:"external_source"`
	ExternalRef    string   `json:"external_ref"`
}

func generateToken() (plain, hash, preview string, err error) {
	buf := make([]byte, 16)
	if _, err = rand.Read(buf); err != nil {
		return "", "", "", err
	}
	plain = tokenPrefix + hex.EncodeToString(buf)
	hash = hashToken(plain)
	preview = tokenPrefix + "****" + plain[len(plain)-4:]
	return plain, hash, preview, nil
}

func hashToken(plain string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(plain)))
	return hex.EncodeToString(sum[:])
}

func parseAmountString(raw string) (int64, error) {
	s := strings.NewReplacer("¥", "", "￥", "", ",", "", " ", "", "元", "").Replace(strings.TrimSpace(raw))
	s = strings.TrimPrefix(s, "+")
	if s == "" || strings.HasPrefix(s, "-") {
		return 0, errs.Invalid()
	}
	whole, frac, hasDot := strings.Cut(s, ".")
	if whole == "" {
		whole = "0"
	}
	for _, r := range whole + frac {
		if r < '0' || r > '9' {
			return 0, errs.Invalid()
		}
	}
	if hasDot && len(frac) > 2 {
		return 0, errs.Invalid()
	}
	for len(frac) < 2 {
		frac += "0"
	}
	w, err := strconv.ParseInt(whole, 10, 64)
	if err != nil {
		return 0, errs.Invalid()
	}
	f, err := strconv.ParseInt(frac, 10, 64)
	if err != nil || w > (1<<62)/100 {
		return 0, errs.Invalid()
	}
	cents := w*100 + f
	if cents <= 0 {
		return 0, errs.Invalid()
	}
	return cents, nil
}
