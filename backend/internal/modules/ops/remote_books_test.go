package ops

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/httpx"
)

// Keep the owner session and HTTPS directory on the parent. Only business
// queries and the remote config should use the selected book's database.
func (f *remoteFixture) childBook() (*remoteFixture, string) {
	f.t.Helper()
	d, id := remoteTestStore(f.t, f.d)
	prefs, err := json.Marshal(identity.DefaultPreferences())
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := d.RW.Exec("insert into preferences(id,body) values(1,?)", string(prefs)); err != nil {
		f.t.Fatal(err)
	}
	f.mu.Lock()
	f.childID = id
	f.mu.Unlock()
	child := &remoteFixture{t: f.t, d: d, router: gin.New(), token: f.token, settings: f.settings}
	child.settings.Revision = ""
	api := httpx.API{RouterGroup: child.router.Group("/api/v1"), DB: f.d, Check: remoteTestKey.Valid,
		Scope: func(c *httpx.C) error {
			c.BookID, c.DB = id, d
			return nil
		}}
	accounts.Register(api)
	ledger.Register(api)
	notifications.Register(api)
	mountRemote(api, f.network)
	return child, id
}

func (f *remoteFixture) snapshotAt(book string, when time.Time) []byte {
	f.t.Helper()
	raw, err := exportArchive(&httpx.C{DB: f.d, Q: f.d.RO, BookID: book, Now: when})
	if err != nil {
		f.t.Fatal(err)
	}
	return raw
}

func TestRemoteSharedDirectoryBookRestore(t *testing.T) {
	for _, kind := range []string{"webdav", "s3"} {
		t.Run(kind, func(t *testing.T) {
			main := makeRemoteFixture(t, kind)
			parentReq := gin.H{"revision": main.configure()}
			parentFile := main.send("POST", "upload", parentReq, 200)
			child, id := main.childBook()
			req := gin.H{"revision": child.configure()}
			child.send("POST", "/accounts", gin.H{"name": "家庭现金", "type": "cash", "initial_balance_cents": 10000}, 201)
			child.send("POST", "/notifications/channels", gin.H{
				"type": "dingtalk", "name": "家庭提醒", "events": []string{}, "schedule_hour": -1,
				"config": gin.H{"webhook_url": "https://example.invalid/fixture-channel"},
			}, 201)
			expense := gin.H{"account_id": 1, "type": "expense", "amount_cents": 1275, "occurred_on": "2026-03-01", "remark": "家庭采购"}
			original := child.send("POST", "/transactions", expense, 201)
			child.send("POST", "/transactions", gin.H{
				"account_id": 1, "type": "income", "amount_cents": 275, "occurred_on": "2026-03-02", "refund_of_id": original["id"],
			}, 201)
			item := child.send("POST", "upload", req, 200)
			when, err := time.Parse(time.RFC3339, item["exported_at"].(string))
			if err != nil {
				t.Fatal(err)
			}
			saved := child.snapshotAt(id, when)
			parent := main.snapshotAt("main", when)
			main.file(item["name"].(string), func(blob []byte) []byte {
				if item["size_bytes"] != float64(len(blob)) || item["sha256"] != fmt.Sprintf("%x", sha256.Sum256(blob)) ||
					bytes.Contains(blob, []byte("家庭采购")) || bytes.Contains(saved, []byte("fixture-channel")) {
					t.Fatal("wrong ciphertext metadata or unredacted archive")
				}
				return blob
			})
			for _, pair := range []struct {
				book             *remoteFixture
				req, file, other gin.H
			}{{main, parentReq, parentFile, item}, {child, req, item, parentFile}} {
				items := pair.book.send("POST", "list", pair.req, 200)["items"].([]any)
				if len(items) != 1 || !reflect.DeepEqual(items[0], map[string]any(pair.file)) {
					t.Fatal("listing in shared directory did not match this book's upload")
				}
				pair.req["name"] = pair.other["name"]
				pair.book.send("POST", "preview", pair.req, 400)
				pair.req["name"] = pair.file["name"]
			}
			expense["amount_cents"] = 333
			child.send("POST", "/transactions", expense, 201)
			changed := child.snapshotAt(id, when)
			older := child.send("POST", "preview", req, 200)
			preview := child.send("POST", "preview", req, 200)
			counts := preview["counts"].(map[string]any)
			if preview["book_id"] != id || !reflect.DeepEqual(preview["file"], map[string]any(item)) ||
				counts["accounts"] != 1.0 || counts["transactions"] != 2.0 || counts["transaction_history"] != 2.0 ||
				counts["account_logs"] != 2.0 || counts["notification_channels"] != 1.0 {
				t.Fatalf("wrong child preview counts: %v", counts)
			}
			req["confirm"], req["token"] = true, older["token"]
			child.send("POST", "restore", req, 409)
			// A preview in another book must leave the child's latest ticket usable.
			main.send("POST", "preview", parentReq, 200)
			req["token"] = preview["token"]
			main.mu.Lock()
			main.override = http.NotFound
			main.mu.Unlock()
			child.send("POST", "restore", req, 404)
			main.mu.Lock()
			main.override = nil
			main.mu.Unlock()
			if bytes.Equal(saved, changed) || !bytes.Equal(changed, child.snapshotAt(id, when)) {
				t.Fatal("preview or failed download overwrote newer data")
			}
			result := child.send("POST", "restore", req, 200)
			if !reflect.DeepEqual(counts, result["counts"]) || !bytes.Equal(saved, child.snapshotAt(id, when)) ||
				!bytes.Equal(parent, main.snapshotAt("main", when)) {
				t.Fatal("restored archive, counts or parent ledger changed")
			}
			txs := child.send("GET", "/transactions", nil, 200)
			channels := child.send("GET", "/notifications/channels", nil, 200)["items"].([]any)
			if txs["expense_cents"] != 1000.0 || txs["income_cents"] != 0.0 || len(channels) != 1 || channels[0].(map[string]any)["has_secret"] != true {
				t.Fatal("restored refund or local notification credential is unusable")
			}
		})
	}
}
