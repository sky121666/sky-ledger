package accounts

import (
	"math/big"
	"strings"
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// Every wire integer must also survive JSON.parse. Products can be much larger.
// The sum or difference of up to three bounded amounts fits comfortably in int64.
const assetMax = 1<<53 - 1

func assetBounded(values ...int64) bool {
	for _, v := range values {
		if v < -assetMax || v > assetMax {
			return false
		}
	}
	return true
}

func assetRange() error { return errs.BadRequest("金额或数量超出可精确记录的范围") }

// roundProduct returns round-half-up(a*b/d) for nonnegative integers.
func roundProduct(a, b, d int64) (int64, error) {
	if a < 0 || b < 0 || d <= 0 {
		return 0, errs.Invalid()
	}
	n := new(big.Int).Mul(big.NewInt(a), big.NewInt(b))
	n.Add(n, big.NewInt(d/2)).Quo(n, big.NewInt(d))
	if !n.IsInt64() || n.Int64() > assetMax {
		return 0, assetRange()
	}
	return n.Int64(), nil
}

type assetOrder struct {
	AccountID     int64  `json:"account_id"`
	CashAccountID *int64 `json:"cash_account_id"`
	Kind          string `json:"kind"`
	OccurredOn    string `json:"occurred_on"`
}

func (b assetOrder) valid(cash bool) bool {
	_, e := httpx.Date(b.OccurredOn, time.DateOnly)
	return e == nil && b.AccountID > 0 && (b.CashAccountID != nil) == cash &&
		(!cash || *b.CashAccountID > 0 && *b.CashAccountID != b.AccountID)
}

type assetLinks struct {
	ID            int64  `json:"id"`
	CreatedAt     string `json:"created_at"`
	TransactionID *int64 `json:"transaction_id"`
	AdjustmentID  *int64 `json:"adjustment_id"`
}

type trade struct {
	assetOrder
	Symbol         string `json:"symbol"`
	QuantityMicros int64  `json:"quantity_micros"`
	PriceCents     int64  `json:"price_cents"`
	FeeCents       int64  `json:"fee_cents"`
}

type assetEvent struct {
	assetLinks
	trade
	AmountCents     int64 `json:"amount_cents"`
	AdjustmentCents int64 `json:"adjustment_cents"`
}

type assetTotals struct {
	MarketCents     int64 `json:"market_cents"`
	CostCents       int64 `json:"cost_cents"`
	RealizedCents   int64 `json:"realized_cents"`
	UnrealizedCents int64 `json:"unrealized_cents"`
	FeesCents       int64 `json:"fees_cents"`
}

type position struct {
	assetTotals
	Symbol         string `json:"symbol"`
	QuantityMicros int64  `json:"quantity_micros"`
	PriceCents     int64  `json:"price_cents"`
	ValuedOn       string `json:"valued_on"`
}

func (p assetTotals) valid() bool {
	return assetBounded(p.MarketCents, p.CostCents, p.RealizedCents, p.UnrealizedCents, p.FeesCents, p.RealizedCents+p.UnrealizedCents)
}

// The settlement transfer includes fees. Adjust the investment account by
// exactly the difference between the market value change and the transfer.
// No other component needs to add holdings to net worth.
func applyTrade(p position, b trade) (position, AssetPosting, error) {
	var m AssetPosting
	if !httpx.In(b.Kind, "buy sell price") || !b.valid(b.Kind != "price") ||
		!assetText(b.Symbol, 40) || b.Symbol != strings.ToUpper(b.Symbol) ||
		b.PriceCents <= 0 || b.FeeCents < 0 || !assetBounded(b.PriceCents, b.QuantityMicros, b.FeeCents) {
		return p, m, errs.Invalid()
	}
	if b.OccurredOn < p.ValuedOn {
		return p, m, errs.BadRequest("日期不能早于该标的上次估值日")
	}
	oldMarket := p.MarketCents
	var net int64
	if b.Kind == "price" {
		if b.QuantityMicros != 0 || b.FeeCents != 0 || p.QuantityMicros == 0 {
			return p, m, errs.BadRequest("仅能为持仓更新价格，请勿填写数量或费用")
		}
	} else {
		gross, e := roundProduct(b.QuantityMicros, b.PriceCents, 1_000_000)
		if e != nil {
			return p, m, e
		}
		if gross == 0 {
			return p, m, errs.BadRequest("成交额不足一分")
		}
		if b.Kind == "buy" {
			net = gross + b.FeeCents
			p.QuantityMicros += b.QuantityMicros
			p.CostCents += net
		} else {
			if b.QuantityMicros > p.QuantityMicros {
				return p, m, errs.BadRequest("卖出数量超过持仓")
			}
			if gross <= b.FeeCents {
				return p, m, errs.BadRequest("卖出费用须小于成交额")
			}
			cost, e := roundProduct(p.CostCents, b.QuantityMicros, p.QuantityMicros)
			if e != nil {
				return p, m, e
			}
			net = b.FeeCents - gross
			p.RealizedCents += -net - cost
			p.CostCents -= cost
			p.QuantityMicros -= b.QuantityMicros
		}
		p.FeesCents += b.FeeCents
		m = b.transfer(net)
	}
	market, e := roundProduct(p.QuantityMicros, b.PriceCents, 1_000_000)
	if e != nil {
		return p, m, e
	}
	p.MarketCents, p.UnrealizedCents = market, market-p.CostCents
	p.Symbol, p.PriceCents, p.ValuedOn = b.Symbol, b.PriceCents, b.OccurredOn
	m.Adjustment = market - oldMarket - net
	m.Remark = map[string]string{"price": "更新价格", "buy": "买入", "sell": "卖出"}[b.Kind] + " · " + b.Symbol
	if !p.valid() || !assetBounded(p.QuantityMicros, net, m.Adjustment) {
		return p, m, assetRange()
	}
	return p, m, nil
}

type fxInput struct {
	assetOrder
	OriginalCents int64 `json:"original_cents"`
}

type fxEntry struct {
	assetLinks
	fxInput
	Quote
	AmountCents     int64  `json:"amount_cents"`
	AdjustmentCents int64  `json:"adjustment_cents"`
	Remark          string `json:"remark"`
}

type currencyBalance struct {
	Currency      string `json:"currency"`
	OriginalCents int64  `json:"original_cents"`
	CostCents     int64  `json:"cost_cents"`
	RealizedCents int64  `json:"realized_cents"`
	UpdatedOn     string `json:"updated_on"`
}

func applyFX(balances map[string]currencyBalance, b fxEntry) (AssetPosting, error) {
	var m AssetPosting
	direct := httpx.In(b.Kind, "income expense")
	if !direct && !httpx.In(b.Kind, "exchange redeem") || !b.assetOrder.valid(!direct) || !b.Quote.valid() ||
		b.OriginalCents <= 0 || !assetBounded(b.OriginalCents) {
		return m, errs.Invalid()
	}
	if b.RateOn > b.OccurredOn {
		return m, errs.BadRequest("请选用交易日或更早的汇率")
	}
	n, e := roundProduct(b.OriginalCents, b.RateE8, 100_000_000)
	if e != nil {
		return m, e
	}
	if n == 0 {
		return m, errs.BadRequest("折合金额不足一分")
	}
	if direct {
		return AssetPosting{Type: b.Kind, AccountID: b.AccountID, Amount: n, Remark: b.Remark}, nil
	}
	p := balances[b.Currency]
	if b.OccurredOn < p.UpdatedOn {
		return m, errs.BadRequest("日期不能早于上次兑换日")
	}
	p.Currency, p.UpdatedOn = b.Currency, b.OccurredOn
	if b.Kind == "exchange" {
		p.OriginalCents += b.OriginalCents
		p.CostCents += n
		m = b.transfer(n)
	} else {
		if p.OriginalCents < b.OriginalCents {
			return m, errs.BadRequest("兑回金额超过该账户的购汇余额")
		}
		cost, e := roundProduct(p.CostCents, b.OriginalCents, p.OriginalCents)
		if e != nil {
			return m, e
		}
		p.OriginalCents -= b.OriginalCents
		p.CostCents -= cost
		m = b.transfer(-n)
		m.Adjustment = n - cost
		p.RealizedCents += m.Adjustment
	}
	if !assetBounded(p.OriginalCents, p.CostCents, p.RealizedCents) {
		return m, assetRange()
	}
	m.Remark = b.Remark
	balances[b.Currency] = p
	return m, nil
}
