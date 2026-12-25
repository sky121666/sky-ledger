package inventory

import (
	"encoding/json"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type shoppingRecord struct {
	ID            int64  `json:"id"`
	RequestKey    string `json:"request_key"`
	ImageSHA256   string `json:"image_sha256"`
	ReceiptJSON   string `json:"receipt_json"`
	TransactionID int64  `json:"transaction_id"`
	CreatedAt     string `json:"created_at"`
	Active        bool   `json:"active"`
}

const shoppingSelect = `select r.*,exists(select 1 from transactions t where t.id=r.transaction_id
	and t.client_key='shopping:'||r.request_key) as active from shopping_receipts r`

func (r shoppingRecord) receipt() (ShoppingReceipt, error) {
	var b ShoppingReceipt
	if r.TransactionID <= 0 || !shoppingKey.MatchString(r.RequestKey) || json.Unmarshal([]byte(r.ReceiptJSON), &b) != nil ||
		b.ImageSHA256 != r.ImageSHA256 || b.validate() != nil {
		return b, errs.Invalid()
	}
	// The same canonical representation is used for idempotent retries.
	raw, err := json.Marshal(b)
	if err != nil || string(raw) != r.ReceiptJSON {
		return b, errs.Invalid()
	}
	return b, nil
}

// ValidateShoppingBackup permits historical snapshots of deleted purchases
// and consumed stock. A matching live client key must still identify the same transaction.
func ValidateShoppingBackup(q db.Query) error {
	records, err := db.Select[shoppingRecord](q, `select r.*,exists(select 1 from transactions t
		where t.client_key='shopping:'||r.request_key and t.id<>r.transaction_id) as active from shopping_receipts r`)
	if err != nil {
		return err
	}
	for _, r := range records {
		if _, err = r.receipt(); err != nil || r.Active {
			return errs.Invalid()
		}
	}
	return nil
}

// Claim both keys before any side effects. Under PostgreSQL READ COMMITTED,
// the next statement sees the committed winner of a concurrent insert.
func reserveShopping(c *httpx.C, key string, b ShoppingReceipt) (int64, error) {
	raw, err := json.Marshal(b)
	if err != nil {
		return 0, err
	}
	result, err := c.Q.Exec(`insert into shopping_receipts(request_key,image_sha256,receipt_json,transaction_id,created_at)
		values(?,?,?,0,?) on conflict do nothing`, key, b.ImageSHA256, string(raw), c.Stamp())
	if err != nil {
		return 0, err
	}
	n, err := result.RowsAffected()
	if err != nil || n == 1 {
		return 0, err
	}
	existing, err := db.Select[shoppingRecord](c.Q, shoppingSelect+` where request_key=? or (image_sha256<>'' and image_sha256=?)`, key, b.ImageSHA256)
	if err != nil {
		return 0, err
	}
	if len(existing) != 1 || existing[0].ReceiptJSON != string(raw) {
		return 0, errs.Conflict("这张小票或提交编号已有不同的记账内容，请核对历史小票")
	}
	if !existing[0].Active {
		return 0, errs.Conflict("这张小票的交易已删除，请检查回收站，商品不会重复入库")
	}
	return existing[0].TransactionID, nil
}

func stockShopping(c *httpx.C, b ShoppingReceipt) error {
	created := map[[2]string]int64{}
	for _, v := range b.Items {
		if !v.Stock {
			continue
		}
		id := v.ItemID
		if id == 0 {
			k := [2]string{v.Name, v.Unit}
			id = created[k]
			if id == 0 {
				var err error
				id, err = db.Insert(c.Q, "insert into inventory_items(name,unit) values(?,?)", v.Name, v.Unit)
				if err != nil {
					return err
				}
				uid, err := db.EnsureSyncUID(c.Q, "inventory_items", id)
				if err != nil {
					return err
				}
				if err := appendInventorySync(c, id, uid, "upsert", &Item{ID: id, SyncUID: uid, Name: v.Name, Unit: v.Unit}); err != nil {
					return err
				}
				created[k] = id
			}
		} else {
			res, err := c.Q.Exec(`update inventory_items set needs_restock=0, snoozed_until=''
				where id=? and coalesce(unit,'')=?`, id, v.Unit)
			if err != nil {
				return err
			}
			if n, err := res.RowsAffected(); err != nil {
				return err
			} else if n != 1 {
				return errs.Conflict("入库物品不存在或单位已变化，请重新选择")
			}
		}
		p := httpx.Patch{}
		for k, val := range map[string]any{"quantity": v.Quantity, "unit": v.Unit, "expires_on": v.ExpiresOn,
			"note": strings.TrimSpace("购物小票 · " + b.OccurredOn + " " + b.Merchant)} {
			if err := p.Set(k, val); err != nil {
				return err
			}
		}
		if _, err := batch(c, 0, id, p); err != nil {
			return err
		}
	}
	return nil
}
