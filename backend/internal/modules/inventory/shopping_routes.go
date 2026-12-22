package inventory

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type ShoppingWriter func(*httpx.C, string, ShoppingReceipt, []ShoppingAllocation) (int64, error)

type shoppingResult struct {
	TransactionID int64                `json:"transaction_id"`
	StockCount    int                  `json:"stock_count"`
	Allocations   []ShoppingAllocation `json:"allocations"`
	Replayed      bool                 `json:"replayed"`
}

func RegisterShopping(a httpx.API, post ShoppingWriter) {
	const path = "/inventory/shopping"
	a.Route("POST", path, func(c *httpx.C) (any, error) {
		key := c.GetHeader("Idempotency-Key")
		if !shoppingKey.MatchString(key) {
			return nil, errs.BadRequest("需要有效的小票提交编号")
		}
		b, err := httpx.Bind[ShoppingReceipt](c)
		if err != nil {
			return nil, err
		}
		if err = b.validate(); err != nil {
			return nil, err
		}
		id, err := reserveShopping(c, key, b)
		if err != nil {
			return nil, err
		}
		out := shoppingResult{TransactionID: id, Replayed: id > 0, Allocations: b.allocations()}
		for _, v := range b.Items {
			if v.Stock {
				out.StockCount++
			}
		}
		c.StatusCode = 201
		if out.Replayed {
			return out, nil
		}
		out.TransactionID, err = post(c, "shopping:"+key, b, out.Allocations)
		if err != nil {
			return nil, err
		}
		if err = stockShopping(c, b); err != nil {
			return nil, err
		}
		_, err = c.Q.Exec("update shopping_receipts set transaction_id=? where request_key=?", out.TransactionID, key)
		return out, err
	})
	a.Route("GET", path, shoppingList)
}

func shoppingList(c *httpx.C) (any, error) {
	type entry struct {
		ID            int64           `json:"id"`
		TransactionID int64           `json:"transaction_id"`
		CreatedAt     string          `json:"created_at"`
		Active        bool            `json:"active"`
		Receipt       ShoppingReceipt `json:"receipt"`
	}
	p, err := c.Page(10)
	if err != nil || p.Size > 50 {
		return nil, errs.Invalid()
	}
	if err = c.Q.QueryRow("select count(*) from shopping_receipts").Scan(&p.Total); err != nil {
		return nil, err
	}
	records, err := db.Select[shoppingRecord](c.Q, shoppingSelect+" order by r.id desc limit ? offset ?", p.Size, p.Offset())
	if err != nil {
		return nil, err
	}
	result := make([]entry, 0, len(records))
	for _, r := range records {
		b, err := r.receipt()
		if err != nil {
			return nil, err
		}
		result = append(result, entry{r.ID, r.TransactionID, r.CreatedAt, r.Active, b})
	}
	return struct {
		httpx.Page
		Items []entry `json:"items"`
	}{p, result}, nil
}
