package accounts

import (
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// The ledger owns creation, history and posting of transactions. A price
// change only requires the normal account adjustment path.
type AssetWriter func(*httpx.C, AssetPosting, string) (int64, error)

func lockAssets(c *httpx.C, b assetOrder, version *int64) (assetBook, error) {
	var empty assetBook
	if version == nil || *version < 0 || b.AccountID <= 0 || b.OccurredOn > c.Today() {
		return empty, errs.BadRequest("请检查账户、版本和日期，暂不支持未来交易")
	}
	ids := []int64{b.AccountID}
	if b.CashAccountID != nil {
		if *b.CashAccountID <= 0 || *b.CashAccountID == b.AccountID {
			return empty, errs.Invalid()
		}
		ids = append(ids, *b.CashAccountID)
	}
	if e := LockMany(c.Q, ids...); e != nil {
		return empty, e
	}
	for _, id := range ids {
		a, e := Get(c.Q, id)
		if e != nil {
			return empty, e
		}
		if a.IsArchived {
			return empty, errs.BadRequest("无法使用已归档的账户")
		}
		if Debt(a.Type) && !httpx.In(b.Kind, "income expense") {
			return empty, errs.BadRequest("投资和兑换须使用资产账户")
		}
	}
	book, e := loadAssetBook(c.Q, b.AccountID, nil)
	if e != nil {
		return empty, e
	}
	v := book.FXVersion
	if httpx.In(b.Kind, "buy sell price") {
		v = book.TradeVersion
	}
	if *version != v {
		return empty, staleAssets()
	}
	return book, nil
}

func postAssets(c *httpx.C, b assetOrder, m AssetPosting, write AssetWriter) (assetLinks, error) {
	l := assetLinks{CreatedAt: c.Stamp()}
	if m.Amount > 0 {
		if httpx.In(b.Kind, "exchange buy") {
			a, e := Get(c.Q, m.AccountID)
			if e != nil {
				return l, e
			}
			if a.BalanceCents < m.Amount {
				return l, errs.BadRequest("结算账户余额不足")
			}
		}
		id, e := write(c, m, b.OccurredOn)
		if e != nil {
			return l, e
		}
		l.TransactionID = &id
	}
	if m.Adjustment != 0 {
		log := Log{Type: "adjustment", OccurredOn: b.OccurredOn, Remark: "估值差额 · " + m.Remark}
		if e := Post(c, b.AccountID, m.Adjustment, log); e != nil {
			return l, e
		}
		// All posters take the same account lock. No other writer can add
		// a log to this account until the request transaction commits.
		var id int64
		if e := c.Q.QueryRow("select id from account_logs where account_id=? order by id desc limit 1", b.AccountID).Scan(&id); e != nil {
			return l, e
		}
		l.AdjustmentID = &id
	}
	for _, id := range []*int64{&b.AccountID, b.CashAccountID} {
		if id != nil {
			a, e := Get(c.Q, *id)
			if e != nil {
				return l, e
			}
			if !assetBounded(a.BalanceCents) {
				return l, assetRange()
			}
		}
	}
	return l, nil
}

func RecordAssetFX(c *httpx.C, write AssetWriter) (any, error) {
	b, e := httpx.Bind[struct {
		fxInput
		Version     *int64 `json:"version"`
		RateID      int64  `json:"rate_id"`
		RateVersion int64  `json:"rate_version"`
		Remark      string `json:"remark"`
		CategoryID  *int64 `json:"category_id"`
	}](c)
	if e != nil {
		return nil, e
	}
	b.Remark = strings.TrimSpace(b.Remark)
	if b.CategoryID != nil && (*b.CategoryID <= 0 || !httpx.In(b.Kind, "expense income")) || b.Remark != "" && !assetText(b.Remark, 240) {
		return nil, errs.Invalid()
	}
	book, e := lockAssets(c, b.assetOrder, b.Version)
	if e != nil {
		return nil, e
	}
	quote, e := lockRate(c.Q, b.RateID, b.RateVersion)
	if e != nil {
		return nil, e
	}
	remark := map[string]string{"expense": "外币支出", "income": "外币收入", "exchange": "购汇", "redeem": "兑回"}[b.Kind] + " · " + quote.Currency
	if b.Remark != "" {
		remark += " · " + b.Remark
	}
	f := fxEntry{fxInput: b.fxInput, Quote: quote, Remark: remark}
	m, e := applyFX(book.Balances, f)
	if e != nil {
		return nil, e
	}
	m.CategoryID = b.CategoryID
	f.assetLinks, e = postAssets(c, b.assetOrder, m, write)
	if e != nil {
		return nil, e
	}
	f.AmountCents, f.AdjustmentCents = m.Amount, m.Adjustment
	f.ID, e = db.Insert(c.Q, `insert into asset_fx(account_id,cash_account_id,kind,occurred_on,created_at,transaction_id,adjustment_id,
		original_cents,currency,rate_e8,rate_on,source) values(?,?,?,?,?,?,?,?,?,?,?,?)`,
		f.AccountID, f.CashAccountID, f.Kind, f.OccurredOn, f.CreatedAt, f.TransactionID, f.AdjustmentID,
		f.OriginalCents, f.Currency, f.RateE8, f.RateOn, f.Source)
	c.StatusCode = 201
	return f, e
}

func RecordAssetTrade(c *httpx.C, write AssetWriter) (any, error) {
	b, e := httpx.Bind[struct {
		trade
		Version *int64 `json:"version"`
	}](c)
	if e != nil {
		return nil, e
	}
	b.Symbol = strings.ToUpper(strings.TrimSpace(b.Symbol))
	book, e := lockAssets(c, b.assetOrder, b.Version)
	if e != nil {
		return nil, e
	}
	m, e := book.applyTrade(b.trade)
	if e != nil {
		return nil, e
	}
	l, e := postAssets(c, b.assetOrder, m, write)
	if e != nil {
		return nil, e
	}
	l.ID, e = db.Insert(c.Q, `insert into asset_events(account_id,cash_account_id,kind,occurred_on,created_at,transaction_id,adjustment_id,
		symbol,quantity_micros,price_cents,fee_cents) values(?,?,?,?,?,?,?,?,?,?,?)`,
		b.AccountID, b.CashAccountID, b.Kind, b.OccurredOn, l.CreatedAt, l.TransactionID, l.AdjustmentID,
		b.Symbol, b.QuantityMicros, b.PriceCents, b.FeeCents)
	c.StatusCode = 201
	return assetEvent{l, b.trade, m.Amount, m.Adjustment}, e
}
