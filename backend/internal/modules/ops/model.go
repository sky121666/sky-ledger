package ops

import (
	"bytes"
	"encoding/json"
	"math"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

var tables = strings.Fields("preferences accounts categories tags transactions requests account_logs templates recurring budgets plans lendings records inventory_items batches providers import_batches")

const format = "sky-ledger-v2"

type backupImage struct {
	ItemID    int64  `json:"item_id"`
	MimeType  string `json:"mime_type"`
	Data      string `json:"data"`
	UpdatedAt string `json:"updated_at"`
}

type dataSet map[string][]httpx.Patch
type BackupDuplicateIgnoreRule struct {
	ID          int64  `json:"id"`
	Type        string `json:"type"`
	AccountID   int64  `json:"account_id"`
	AmountCents int64  `json:"amount_cents"`
	Remark      string `json:"remark"`
	CreatedAt   string `json:"created_at"`
}

// An absent scope is reserved for old main-book backups. Never silently
// accept a duplicate, null or empty scope from an untrusted JSON document.
type archiveBook string

func (id *archiveBook) UnmarshalJSON(raw []byte) error {
	var value string
	if *id != "" || json.Unmarshal(raw, &value) != nil || value == "" {
		return errs.Invalid()
	}
	*id = archiveBook(value)
	return nil
}

// A nil slice means a legacy archive omitted the collection. Reject null and
// duplicate keys so they cannot be mistaken for an omission or an empty array.
type archiveRows[T any] []T

func (rows *archiveRows[T]) UnmarshalJSON(raw []byte) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	d.DisallowUnknownFields()
	start, err := d.Token()
	if *rows != nil || err != nil || start != json.Delim('[') {
		return errs.Invalid()
	}
	// Decode one row at a time to avoid buffering the entire image array again.
	*rows = archiveRows[T]{}
	for d.More() {
		var row *T
		if err = d.Decode(&row); err != nil {
			return err
		}
		if row == nil {
			return errs.Invalid()
		}
		*rows = append(*rows, *row)
	}
	_, err = d.Token()
	return err
}

type backup struct {
	BookID               archiveBook                              `json:"book_id"`
	DuplicateIgnoreRules archiveRows[BackupDuplicateIgnoreRule]   `json:"duplicate_ignore_rules"`
	Format               string                                   `json:"format"`
	SchemaVersion        int64                                    `json:"schema_version"`
	ExportedAt           string                                   `json:"exported_at"`
	Data                 dataSet                                  `json:"data"`
	Images               archiveRows[backupImage]                 `json:"images"`
	NotificationChannels archiveRows[notifications.BackupChannel] `json:"notification_channels"`
}

type secret struct {
	ID      int64  `json:"id"`
	BaseURL string `json:"base_url"`
	APIKey  string `json:"api_key"`
}

func validate(table string, r httpx.Patch, fields []string) error {
	if r == nil {
		return errs.Invalid()
	}
	if table == "providers" {
		if r["allow_data_upload"] == nil {
			_ = r.Set("allow_data_upload", false)
		}
		if r["allow_private_ip"] == nil {
			_ = r.Set("allow_private_ip", false)
		}
	}
	if httpx.In(table, "accounts categories tags budgets templates recurring plans lendings inventory_items") {
		if r["sync_uid"] == nil || string(r["sync_uid"]) == "null" {
			_ = r.Set("sync_uid", "")
		}
	}
	if table == "transactions" {
		if r["client_key"] == nil || string(r["client_key"]) == "null" {
			_ = r.Set("client_key", "")
		}
		if r["external_source"] == nil || string(r["external_source"]) == "null" {
			_ = r.Set("external_source", "")
		}
		if r["external_ref"] == nil || string(r["external_ref"]) == "null" {
			_ = r.Set("external_ref", "")
		}
		if r["suspect_of_id"] == nil {
			r["suspect_of_id"] = json.RawMessage("null")
		}
		if r["exclude_from_stats"] == nil || string(r["exclude_from_stats"]) == "null" {
			_ = r.Set("exclude_from_stats", false)
		}
		if r["refund_of_id"] == nil {
			r["refund_of_id"] = json.RawMessage("null")
		}
	}
	if len(r) != len(fields) {
		return errs.Invalid()
	}
	for _, k := range fields {
		if r[k] == nil {
			return errs.Invalid()
		}
	}
	var id int64
	if r.Decode("id", &id) != nil || id <= 0 || id == math.MaxInt64 {
		return errs.Invalid()
	}
	for _, k := range []string{"occurred_on", "opened_on", "expires_on", "next_due_date", "due_date", "created_at", "updated_at", "snoozed_until", "month"} {
		if r[k] == nil {
			continue
		}
		var s string
		if r.Decode(k, &s) != nil {
			return errs.Invalid()
		}
		if s == "" && httpx.In(k, "opened_on expires_on next_due_date due_date snoozed_until") {
			continue
		}
		layout := time.DateOnly
		if k == "month" {
			layout = "2006-01"
		} else if httpx.In(k, "created_at updated_at snoozed_until") {
			layout = time.RFC3339
		}
		if _, e := httpx.Date(s, layout); e != nil {
			return e
		}
	}
	if httpx.In(table, "accounts categories tags budgets templates recurring plans lendings inventory_items") {
		var uid string
		if r.Decode("sync_uid", &uid) != nil || utf8.RuneCountInString(uid) > 128 || len(uid) > 256 {
			return errs.Invalid()
		}
	}
	var body string
	switch table {
	case "providers":
		if r.Decode("base_url", &body) != nil {
			return errs.Invalid()
		}
		u, err := url.Parse(body)
		if err != nil || !httpx.In(u.Scheme, "http https") || u.Host == "" || u.User != nil {
			return errs.Invalid()
		}
	case "preferences":
		var p identity.Preferences
		if r.Decode("body", &body) != nil || json.Unmarshal([]byte(body), &p) != nil {
			return errs.Invalid()
		}
		return identity.Validate(p)
	case "templates", "recurring", "requests":
		k := "body"
		if table == "requests" {
			k = "response"
		}
		var m httpx.Patch
		if r.Decode(k, &body) != nil || json.Unmarshal([]byte(body), &m) != nil || m == nil {
			return errs.Invalid()
		}
	case "transactions":
		var tags []string
		if r.Decode("tags", &body) != nil || json.Unmarshal([]byte(body), &tags) != nil || tags == nil {
			return errs.Invalid()
		}
		for _, k := range []string{"client_key", "external_source", "external_ref"} {
			var s string
			if r.Decode(k, &s) != nil || utf8.RuneCountInString(s) > 128 || len(s) > 256 {
				return errs.Invalid()
			}
		}
	case "plans":
		var day int
		if r.Decode("due_day", &day) != nil || day < 1 || day > 31 {
			return errs.Invalid()
		}
	}
	return nil
}
