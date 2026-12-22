package ops

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func (f *remoteFixture) importRevision() string {
	f.t.Helper()
	v, err := db.ImportRevision(f.d.RO)
	if err != nil {
		f.t.Fatal(err)
	}
	return v
}

func TestRemoteFlow(t *testing.T) {
	for _, kind := range []string{"webdav", "s3"} {
		t.Run(kind, func(t *testing.T) {
			f := makeRemoteFixture(t, kind)
			if f.send("GET", "config", nil, 200)["revision"] != "" {
				t.Fatal("unexpected configuration")
			}
			v := f.configure()
			config := f.send("GET", "config", nil, 200)
			if config["revision"] != v || config["secure_transport"] != true || config["username"] != nil || config["secret"] != nil {
				t.Fatal("unsafe configuration")
			}
			var sealed string
			if err := f.d.RO.QueryRow("select sealed from remote_backup_config").Scan(&sealed); err != nil || !crypto.IsEncrypted(sealed) || strings.Contains(sealed, remoteTestSecret) || strings.Contains(sealed, "example.com") {
				t.Fatal("settings were not sealed together")
			}
			req := gin.H{"revision": v}
			f.send("POST", "test", req, 200)
			if len(f.send("POST", "list", req, 200)["items"].([]any)) != 0 {
				t.Fatal("expected empty directory")
			}
			item := f.send("POST", "upload", req, 200)
			name := item["name"].(string)
			var original []byte
			f.file(name, func(data []byte) []byte {
				if bytes.Contains(data, []byte("private account")) || bytes.Contains(data, []byte(remoteTestSecret)) {
					t.Fatal("unencrypted data")
				}
				original = bytes.Clone(data)
				return data
			})
			file, ok := parseRemoteFile("main", name, int64(len(original)))
			raw, err := openRemote(f.d.Vault(), "main", file, bytes.Clone(original))
			if !ok || err != nil || !bytes.Contains(raw, []byte("9007199254740993")) || bytes.Contains(raw, []byte("remote_backup_config")) || bytes.Contains(raw, []byte(remoteTestSecret)) {
				t.Fatalf("bad exported data %v", err)
			}
			if _, err = openRemote(f.d.Vault(), "other", file, bytes.Clone(original)); err == nil {
				t.Fatal("decrypted across books")
			}
			f.mu.Lock()
			f.objects["/dav/other/"+name] = nil
			f.objects["/dav/"+strings.Replace(name, "main", "other", 1)] = nil
			f.objects["/fixture-bucket/path/ledger/"+strings.Replace(name, "main", "other", 1)] = nil
			f.mu.Unlock()
			items := f.send("POST", "list", req, 200)["items"].([]any)
			if len(items) != 1 || items[0].(map[string]any)["name"] != name {
				t.Fatal("unexpected remote listing")
			}
			prior := f.importRevision()
			if bytes.Contains(raw, []byte(prior)) || bytes.Contains(raw, []byte("ledger_import_meta")) {
				t.Fatal("private import revision in remote archive")
			}
			f.send("POST", "/backup/clear-data", gin.H{}, 200)
			cleared := f.importRevision()
			if cleared == prior {
				t.Fatal("clear-data retained import approval")
			}
			f.send("GET", "config", nil, 200)
			// A new configuration with a different revision must still open old objects.
			f.send("DELETE", "config", req, 200)
			f.settings.Revision = ""
			req["revision"] = f.configure()
			req["name"] = name
			f.send("POST", "preview", gin.H{"revision": v, "name": name}, 409)
			preview := f.send("POST", "preview", req, 200)
			if preview["counts"].(map[string]any)["accounts"] != float64(1) || preview["book_id"] != "main" {
				t.Fatal("wrong preview")
			}
			req["token"] = preview["token"]
			f.send("POST", "restore", req, 400)
			req["confirm"] = true
			f.file(name, func(data []byte) []byte { data[len(data)-1] ^= 1; return data })
			f.send("POST", "restore", req, 400)
			f.send("POST", "preview", req, 400)
			var rows int
			if e := f.d.RO.QueryRow("select count(*) from accounts").Scan(&rows); e != nil || rows != 0 {
				t.Fatal("preview/tamper changed account")
			}
			f.file(name, func([]byte) []byte { return original })
			f.send("POST", "restore", req, 200)
			if restored := f.importRevision(); restored == prior || restored == cleared {
				t.Fatal("remote restore retained import approval")
			}
			f.send("POST", "restore", req, 409)
			var balance int64
			if e := f.d.RO.QueryRow("select balance_cents from accounts").Scan(&balance); e != nil || balance != 9007199254740993 {
				t.Fatalf("lost integer precision: %d / %v", balance, e)
			}
			if f.send("GET", "config", nil, 200)["revision"] != req["revision"] {
				t.Fatal("config replaced")
			}
		})
	}
}

func TestRemotePreviewGuard(t *testing.T) {
	f := makeRemoteFixture(t, "webdav")
	req := gin.H{"revision": f.configure()}
	req["name"] = f.send("POST", "upload", req, 200)["name"]
	req["confirm"] = true
	req["token"] = "forged"
	f.send("POST", "restore", req, 409)
	req["token"] = f.send("POST", "preview", req, 200)["token"]
	if _, err := f.d.RW.Exec("update accounts set name='newer'"); err != nil {
		t.Fatal(err)
	}
	f.send("POST", "restore", req, 409)
	req["token"] = f.send("POST", "preview", req, 200)["token"]
	if _, err := f.d.RW.Exec("update remote_backup_config set preview_until=0"); err != nil {
		t.Fatal(err)
	}
	f.send("POST", "restore", req, 409)
	req["token"] = f.send("POST", "preview", req, 200)["token"]
	old := f.token
	f.token = f.send("POST", "/auth/login", gin.H{"username": "fixture", "password": "Dummy777!"}, 200)["token"].(string)
	f.send("POST", "restore", req, 409)
	f.token = old
	f.configure()
	f.send("POST", "restore", req, 409)
	var name string
	if e := f.d.RO.QueryRow("select name from accounts").Scan(&name); e != nil || name != "newer" {
		t.Fatal("stale preview changed data")
	}
}

func TestRemoteRestoreRollback(t *testing.T) {
	f := makeRemoteFixture(t, "webdav")
	v := f.configure()
	c := &httpx.C{DB: f.d, Q: f.d.RO, Now: time.Now()}
	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate data from an older writer with an inconsistent balance. It is
	// correctly encrypted but must fail after insertion and roll back all writes.
	bad := bytes.Replace(raw, []byte(`"balance_cents":9007199254740993`), []byte(`"balance_cents":1`), 1)
	if bytes.Equal(raw, bad) {
		t.Fatal("missing account")
	}
	file, blob, err := sealRemote(f.d.Vault(), "main", c.Now, bad)
	if err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.objects["/dav/"+file.Name] = blob
	f.mu.Unlock()
	req := gin.H{"revision": v, "name": file.Name}
	req["token"] = f.send("POST", "preview", req, 200)["token"]
	req["confirm"] = true
	prior := f.importRevision()
	f.send("POST", "restore", req, 400)
	if f.importRevision() != prior {
		t.Fatal("failed restore invalidated import approval")
	}
	var hash string
	var balance int64
	if err = f.d.RO.QueryRow("select preview_hash,balance_cents from remote_backup_config,accounts").Scan(&hash, &balance); err != nil || hash == "" || balance != 9007199254740993 {
		t.Fatalf("incomplete rollback: %v", err)
	}
}

func TestRemoteOwnerAndSettings(t *testing.T) {
	f := makeRemoteFixture(t, "webdav")
	guest := gin.New()
	mountRemote(httpx.API{RouterGroup: guest.Group("/api/v1"), DB: f.d}, f.network)
	for _, path := range []string{"config", "list", "test", "preview", "upload", "restore"} {
		req := httptest.NewRequest("POST", "https://ledger.test/api/v1/backup/remote/"+path, nil)
		if path == "config" {
			req.Method = "GET"
		}
		rec := httptest.NewRecorder()
		guest.ServeHTTP(rec, req)
		if rec.Code != 403 {
			t.Fatalf("%s: allowed non-owner", path)
		}
	}
	body, _ := json.Marshal(f.settings)
	req := httptest.NewRequest("PUT", "http://ledger.test/api/v1/backup/remote/config", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+f.token)
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	if rec.Code != 403 {
		t.Fatal("allowed HTTP credentials")
	}
	vault := f.d.Vault()
	f.d.SetVault(nil)
	f.send("PUT", "config", f.settings, 409)
	f.d.SetVault(vault)
	v := f.configure()
	bad := f.settings
	bad.Endpoint = "https://other.invalid/"
	bad.Secret = ""
	f.send("PUT", "config", bad, 400)
	bad.Secret = remoteTestSecret
	bad.Revision = ""
	f.send("PUT", "config", bad, 409)
	f.send("POST", "preview", gin.H{"revision": v, "name": "../config"}, 400)
	if f.send("GET", "config", nil, 200)["endpoint"] != f.settings.Endpoint {
		t.Fatal("configuration changed without new credentials")
	}
}
