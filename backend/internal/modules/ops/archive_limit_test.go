package ops

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/httpx"
)

func TestArchiveLimitBeforeLocalDownloadOrRemoteUpload(t *testing.T) {
	f := makeRemoteFixture(t, "s3")
	if _, err := f.d.RW.Exec("insert into inventory_items(id,name,unit) values(1,'<用品>','盒')"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.RW.Exec("insert into inventory_images(item_id,mime_type,sha256,data,updated_at) values(1,'image/png','fixture',?,'2026-12-01T10:00:00Z')", bytes.Repeat([]byte{0x3f}, 250)); err != nil {
		t.Fatal(err)
	}
	c := &httpx.C{DB: f.d, Q: f.d.RO, Now: time.Now()}
	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	serve := func(limit int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		c.Context, _ = gin.CreateTestContext(w)
		if _, e := serveArchive(c, limit); e != nil {
			httpx.WriteError(c.Context, e)
		}
		return w
	}
	// The first limit catches the Base64 expansion alone. The second catches
	// the complete JSON including escaping, metadata and all business rows.
	for _, limit := range []int{300, len(raw) - 1} {
		w := serve(limit)
		if w.Code != 413 || w.Header().Get("Content-Disposition") != "" || !strings.Contains(w.Body.String(), "完整数据库备份") {
			t.Fatalf("oversized download returned %d, attachment=%q", w.Code, w.Header().Get("Content-Disposition"))
		}
		if result, e := encodeArchive(c, limit); result != nil || e != archiveTooLarge {
			t.Fatalf("remote plaintext beyond limit returned %v", e)
		}
	}
	w := serve(len(raw))
	if w.Code != 200 || w.Header().Get("Content-Disposition") == "" || !bytes.Equal(raw, w.Body.Bytes()) {
		t.Fatal("retry at exact size did not download the same JSON")
	}
	_, sealed, err := sealRemote(f.d.Vault(), "main", c.Now, raw)
	if err != nil {
		t.Fatal(err)
	}
	if _, data, e := sealRemoteWithin(f.d.Vault(), "main", c.Now, raw, len(sealed)-1); data != nil || e != archiveTooLarge {
		t.Fatalf("encrypted file beyond limit returned %v", e)
	}
	if _, data, e := sealRemoteWithin(f.d.Vault(), "main", c.Now, raw, len(sealed)); e != nil || len(data) != len(sealed) {
		t.Fatalf("encrypted file at exact size returned %v", e)
	}
}
