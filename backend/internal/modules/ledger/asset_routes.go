package ledger

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func init() {
	addFeatureRoutes(func(a httpx.API) {
		a.Route("POST", "/assets/fx", func(c *httpx.C) (any, error) { return accounts.RecordAssetFX(c, writeAsset) })
		a.Route("POST", "/assets/trades", func(c *httpx.C) (any, error) { return accounts.RecordAssetTrade(c, writeAsset) })
	})
	addLedgerChangeGuard(guardAsset)
}

func writeAsset(c *httpx.C, m accounts.AssetPosting, on string) (int64, error) {
	t, e := write(c, 0, Input{Type: m.Type, AccountID: m.AccountID, ToAccountID: m.ToAccountID, AmountCents: m.Amount,
		CategoryID: m.CategoryID, OccurredOn: on, Remark: m.Remark, ExcludeFromStats: m.Type == "transfer", ForceDuplicate: true})
	return t.ID, e
}

// Notes, tags and categorization can still be corrected and rolled back.
// Mutating the posting itself would invalidate later cost basis calculations.
func guardAsset(c *httpx.C, old Transaction, next *Input) error {
	if next != nil && next.Type == old.Type && next.AmountCents == old.AmountCents && next.AccountID == old.AccountID &&
		next.OccurredOn == old.OccurredOn && next.RefundOfID == nil &&
		(next.ToAccountID == nil && old.ToAccountID == nil || next.ToAccountID != nil && old.ToAccountID != nil && *next.ToAccountID == *old.ToAccountID) {
		return nil
	}
	linked, e := accounts.AssetLinked(c, old.ID)
	if e != nil {
		return e
	}
	if linked {
		return errs.Conflict("已锁定外币或持仓流水，无法删除或更改金额、日期和账户")
	}
	return nil
}
