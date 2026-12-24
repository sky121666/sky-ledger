package serverapp

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func registerShopping(a httpx.API) {
	inventory.RegisterShopping(a, postShopping)
}

func postShopping(c *httpx.C, key string, b inventory.ShoppingReceipt, parts []inventory.ShoppingAllocation) (int64, error) {
	if err := accounts.Lock(c.Q, b.AccountID); err != nil {
		return 0, err
	}
	account, err := accounts.Get(c.Q, b.AccountID)
	if err != nil {
		return 0, err
	}
	if account.IsArchived {
		return 0, errs.BadRequest("请选择未归档的付款账户")
	}
	// Free merchandise also needs a valid expense category, even though
	// zero-cent groups are omitted from the ledger splits.
	checked := map[int64]bool{}
	for _, item := range b.Items {
		if checked[item.CategoryID] {
			continue
		}
		var ok bool
		if err := c.Q.QueryRow("select exists(select 1 from categories where id=? and type='expense')", item.CategoryID).Scan(&ok); err != nil {
			return 0, err
		}
		if !ok {
			return 0, errs.BadRequest("请为每件商品选择有效的支出分类")
		}
		checked[item.CategoryID] = true
	}
	remark := b.Merchant
	if remark == "" {
		remark = b.Items[0].Name
	}
	t, reused, err := ledger.CreateWithDedup(c, ledger.Input{
		Type: "expense", AccountID: b.AccountID, OccurredOn: b.OccurredOn, AmountCents: b.AmountCents,
		ClientKey: key, CategoryID: &parts[0].CategoryID, Remark: remark,
	}, "")
	if err != nil {
		return 0, err
	}
	if reused {
		return 0, errs.Conflict("小票编号已被其他交易使用，未重复入库")
	}
	if len(parts) > 1 {
		items := make([]ledger.SplitItem, len(parts))
		for i, v := range parts {
			items[i] = ledger.SplitItem{CategoryID: v.CategoryID, AmountCents: v.AmountCents}
		}
		t, err = ledger.SaveSplits(c, t.ID, t.UpdatedAt, items)
	}
	return t.ID, err
}
