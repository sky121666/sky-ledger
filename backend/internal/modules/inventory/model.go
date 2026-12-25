package inventory

import (
	"time"

	"sky-ledger/internal/platform/httpx"
)

type Item struct {
	ID             int64   `json:"id"`
	SyncUID        string  `json:"sync_uid,omitempty"`
	Name           string  `json:"name"`
	Category       string  `json:"category"`
	IsMedicine     bool    `json:"is_medicine"`
	Barcode        string  `json:"barcode"`
	Unit           string  `json:"unit"`
	NeedsRestock   bool    `json:"needs_restock"`
	SnoozedUntil   string  `json:"snoozed_until"`
	Note           string  `json:"note"`
	ImageURL       string  `json:"image_url"`
	TotalQuantity  float64 `json:"total_quantity"`
	EarliestExpiry string  `json:"earliest_expiry"`
	UrgencyStatus  string  `json:"urgency_status"`
	Batches        []Batch `json:"batches"`
}

type Batch struct {
	ID              int64   `json:"id"`
	ItemID          int64   `json:"item_id"`
	Quantity        float64 `json:"quantity"`
	Unit            string  `json:"unit"`
	OpenedOn        string  `json:"opened_on"`
	ExpiresOn       string  `json:"expires_on"`
	DaysUntilExpiry *int    `json:"days_until_expiry"`
	Status          string  `json:"status"`
	Location        string  `json:"location"`
	Note            string  `json:"note"`
}

type Alerts struct {
	ExpiringSoonCount int64 `json:"expiring_soon_count"`
	ExpiredCount      int64 `json:"expired_count"`
	RestockCount      int64 `json:"restock_count"`
}

type snooze struct {
	Hours int `json:"hours"`
}

func (b *Batch) classify(today string) error {
	b.Status = "no_expiry"
	if b.ExpiresOn == "" {
		return nil
	}
	t, e := httpx.Date(b.ExpiresOn, time.DateOnly)
	if e != nil {
		return e
	}
	now, e := httpx.Date(today, time.DateOnly)
	if e != nil {
		return e
	}
	d := int((t.Unix() - now.Unix()) / 86400)
	b.DaysUntilExpiry = &d
	switch {
	case d < 0:
		b.Status = "expired"
	case d <= 7:
		b.Status = "expiring_soon"
	default:
		b.Status = "future"
	}
	return nil
}
