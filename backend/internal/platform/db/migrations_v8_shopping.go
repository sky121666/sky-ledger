package db

func init() { registerV8("shopping", applyShoppingV8, "+shopping_receipts") }

func applyShoppingV8(tx *Tx) error {
	// Keep the purchase as a historical snapshot. Consuming stock or removing
	// a transaction must not make an old retry add the merchandise again.
	if _, err := tx.Exec(`create table if not exists shopping_receipts (
		id ` + V8ID(tx) + `, request_key text not null unique,
		image_sha256 text not null, receipt_json text not null,
		transaction_id bigint not null check(transaction_id >= 0),
		created_at text not null)`); err != nil {
		return err
	}
	_, err := tx.Exec(`create unique index if not exists shopping_receipts_image
		on shopping_receipts(image_sha256) where image_sha256<>''`)
	return err
}
