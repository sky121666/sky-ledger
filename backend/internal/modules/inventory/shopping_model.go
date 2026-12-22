package inventory

import (
	"math"
	"math/bits"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const maxShoppingCents = 1<<53 - 1

var (
	shoppingKey   = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,100}$`)
	shoppingImage = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// AmountCents on a line is its extended price (quantity already included).
type ShoppingLine struct {
	Name        string  `json:"name"`
	Quantity    float64 `json:"quantity"`
	Unit        string  `json:"unit"`
	AmountCents int64   `json:"amount_cents"`
	CategoryID  int64   `json:"category_id"`
	Stock       bool    `json:"stock"`
	ItemID      int64   `json:"item_id"`
	ExpiresOn   string  `json:"expires_on"`
}

type ShoppingReceipt struct {
	AccountID     int64          `json:"account_id"`
	OccurredOn    string         `json:"occurred_on"`
	Merchant      string         `json:"merchant"`
	AmountCents   int64          `json:"amount_cents"`
	DiscountCents int64          `json:"discount_cents"`
	ImageSHA256   string         `json:"image_sha256"`
	Items         []ShoppingLine `json:"items"`
}

type ShoppingAllocation struct {
	CategoryID  int64 `json:"category_id"`
	AmountCents int64 `json:"amount_cents"`
}

func shoppingText(s string, max int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= max && strings.IndexFunc(s, unicode.IsControl) < 0
}

func (b *ShoppingReceipt) validate() error {
	b.Merchant = strings.TrimSpace(b.Merchant)
	if len(b.Items) < 1 || len(b.Items) > 100 || b.AccountID <= 0 || !shoppingText(b.Merchant, 80) ||
		b.AmountCents <= 0 || b.AmountCents > maxShoppingCents || b.DiscountCents < 0 ||
		(b.ImageSHA256 != "" && !shoppingImage.MatchString(b.ImageSHA256)) {
		return errs.Invalid()
	}
	if _, err := httpx.Date(b.OccurredOn, time.DateOnly); err != nil {
		return err
	}
	var total int64
	for i := range b.Items {
		v := &b.Items[i]
		v.Name, v.Unit = strings.TrimSpace(v.Name), strings.TrimSpace(v.Unit)
		if v.Name == "" || !shoppingText(v.Name, 100) || !shoppingText(v.Unit, 16) || v.CategoryID <= 0 ||
			v.Quantity <= 0 || v.Quantity > 1e6 || math.Round(v.Quantity*1000)/1000 != v.Quantity ||
			v.AmountCents < 0 || v.AmountCents > maxShoppingCents-total || v.ItemID < 0 ||
			(!v.Stock && (v.ItemID != 0 || v.ExpiresOn != "")) {
			return errs.BadRequest("请检查商品名称、数量、行金额、支出分类和入库信息")
		}
		if v.ExpiresOn != "" {
			if _, err := httpx.Date(v.ExpiresOn, time.DateOnly); err != nil {
				return err
			}
		}
		total += v.AmountCents
	}
	if total-b.DiscountCents != b.AmountCents {
		return errs.BadRequest("商品合计减去整单优惠必须等于实付金额")
	}
	return nil
}

// Group before prorating. Award residual cents by descending fractional
// remainder, breaking ties in receipt order. Products can exceed 64 bits.
func (b ShoppingReceipt) allocations() []ShoppingAllocation {
	index := make(map[int64]int)
	var out []ShoppingAllocation
	for _, v := range b.Items {
		i, ok := index[v.CategoryID]
		if !ok {
			i = len(out)
			index[v.CategoryID] = i
			out = append(out, ShoppingAllocation{CategoryID: v.CategoryID})
		}
		out[i].AmountCents += v.AmountCents
	}
	order := make([]int, len(out))
	remainder := make([]uint64, len(out))
	left := b.AmountCents
	for i, v := range out {
		hi, lo := bits.Mul64(uint64(v.AmountCents), uint64(b.AmountCents))
		q, r := bits.Div64(hi, lo, uint64(b.AmountCents+b.DiscountCents))
		out[i].AmountCents = int64(q)
		left -= int64(q)
		order[i], remainder[i] = i, r
	}
	sort.SliceStable(order, func(i, j int) bool { return remainder[order[i]] > remainder[order[j]] })
	for _, i := range order[:left] {
		out[i].AmountCents++
	}
	paid := out[:0]
	for _, v := range out {
		if v.AmountCents > 0 {
			paid = append(paid, v)
		}
	}
	return paid
}
