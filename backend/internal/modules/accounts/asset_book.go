package accounts

import (
	"slices"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type AssetPosting struct {
	Type        string
	AccountID   int64
	ToAccountID *int64
	Amount      int64
	Adjustment  int64
	Remark      string
	CategoryID  *int64
}

func (b assetOrder) transfer(net int64) AssetPosting {
	if net > 0 {
		return AssetPosting{Type: "transfer", AccountID: *b.CashAccountID, ToAccountID: &b.AccountID, Amount: net}
	}
	return AssetPosting{Type: "transfer", AccountID: b.AccountID, ToAccountID: b.CashAccountID, Amount: -net}
}

type assetBook struct {
	AccountID    int64                      `json:"account_id"`
	FXVersion    int64                      `json:"fx_version"`
	TradeVersion int64                      `json:"trade_version"`
	Entries      []fxEntry                  `json:"entries"`
	Events       []assetEvent               `json:"events"`
	Balances     map[string]currencyBalance `json:"balances"`
	Positions    map[string]position        `json:"positions"`
	Totals       assetTotals                `json:"totals"`
}

func (book *assetBook) applyTrade(b trade) (AssetPosting, error) {
	old := book.Positions[b.Symbol]
	p, m, e := applyTrade(old, b)
	if e != nil {
		return m, e
	}
	t := &book.Totals
	t.MarketCents += p.MarketCents - old.MarketCents
	t.CostCents += p.CostCents - old.CostCents
	t.RealizedCents += p.RealizedCents - old.RealizedCents
	t.UnrealizedCents += p.UnrealizedCents - old.UnrealizedCents
	t.FeesCents += b.FeeCents
	if !t.valid() {
		return m, assetRange()
	}
	book.Positions[b.Symbol] = p
	return m, nil
}

func readAssets(c *httpx.C) (any, error) {
	id, e := httpx.Positive(c.Query("account_id"))
	if e != nil {
		return nil, e
	}
	if _, e = Get(c.Q, id); e != nil {
		return nil, e
	}
	return loadAssetBook(c.Q, id, nil)
}

type checkAsset func(assetOrder, assetLinks, AssetPosting) error

func loadAssetBook(q db.Query, id int64, check checkAsset) (assetBook, error) {
	b := assetBook{AccountID: id, Balances: map[string]currencyBalance{}, Positions: map[string]position{}}
	var e error
	b.Entries, e = db.Select[fxEntry](q, `select f.*,t.remark from asset_fx f join transactions t on t.id=f.transaction_id where f.account_id=? order by f.id`, id)
	if e != nil {
		return b, e
	}
	for i := range b.Entries {
		f := &b.Entries[i]
		m, e := applyFX(b.Balances, *f)
		if e != nil {
			return b, e
		}
		if check != nil {
			if e = check(f.assetOrder, f.assetLinks, m); e != nil {
				return b, e
			}
		}
		f.AmountCents, f.AdjustmentCents = m.Amount, m.Adjustment
		b.FXVersion = f.ID
	}
	b.Events, e = db.Select[assetEvent](q, "select * from asset_events where account_id=? order by id", id)
	if e != nil {
		return b, e
	}
	for i := range b.Events {
		v := &b.Events[i]
		m, e := b.applyTrade(v.trade)
		if e != nil {
			return b, e
		}
		if check != nil {
			if e = check(v.assetOrder, v.assetLinks, m); e != nil {
				return b, e
			}
		}
		v.AmountCents, v.AdjustmentCents = m.Amount, m.Adjustment
		b.TradeVersion = v.ID
	}
	slices.Reverse(b.Entries)
	slices.Reverse(b.Events)
	return b, nil
}
