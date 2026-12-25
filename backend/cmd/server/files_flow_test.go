package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

const filesURL = "/transactions/1/files"

func filesPNG(t *testing.T, red uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(1, 1, color.RGBA{R: red, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type filesRequest struct {
	method, path, version, mime, book, disposition string
	raw                                            []byte
}

func (op filesRequest) send(f *fixture) *httptest.ResponseRecorder {
	r := httptest.NewRequest(op.method, "/api/v1"+op.path, bytes.NewReader(op.raw))
	if f.token != "" {
		r.Header.Set("Authorization", "Bearer "+f.token)
	}
	r.Header.Set("Content-Type", op.mime)
	r.Header.Set("If-Unmodified-Since", op.version)
	if op.book != "" {
		r.Header.Set("X-Book-ID", op.book)
	}
	if op.disposition != "" {
		r.Header.Set("Content-Disposition", op.disposition)
	}
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, r)
	return w
}

func (op filesRequest) expect(f *fixture, status int) *httptest.ResponseRecorder {
	f.t.Helper()
	w := op.send(f)
	if w.Code != status {
		f.t.Fatalf("%s %s got %d want %d", op.method, op.path, w.Code, status)
	}
	return w
}

func filesVersion(out object) string { return Str(out["transaction"].(object)["updated_at"]) }

func filesFixture(t *testing.T, key string) *fixture {
	t.Helper()
	d, err := db.Open(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	vault, err := crypto.NewVault(strings.Repeat(key, 64))
	if err != nil {
		t.Fatal(err)
	}
	d.SetVault(vault)
	r, closeRouter := setupRouter(d, config.Config{Mode: "test", Secret: strings.Repeat("x", 32)})
	t.Cleanup(closeRouter)
	f := &fixture{r: r, t: t}
	f.token = Str(f.create("/auth/init", object{"username": "Sky", "password": "abcdef"})["token"])
	return f
}

func filesStart(f *fixture) filesRequest {
	f.t.Helper()
	f.account("cash", 10000)
	entry := f.create("/transactions", tx("expense", 110, "2026-03-03"))
	return filesRequest{method: "POST", path: filesURL, mime: "image/png", raw: filesPNG(f.t, 13), version: Str(entry["updated_at"])}
}

func TestFilesLifecycle(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	op := filesStart(f)
	anon := &fixture{t: t, r: f.r}
	get := filesRequest{method: "GET", path: filesURL + "/1"}
	del := filesRequest{method: "DELETE", path: get.path}
	for _, req := range []filesRequest{op, get, del, {method: "GET", path: filesURL}} {
		req.expect(anon, 401)
	}
	for _, bad := range []filesRequest{
		{raw: op.raw, mime: "image/png", disposition: `attachment; filename="../../test.html"`, version: op.version},
		{raw: op.raw, mime: "image/png"},
		{raw: op.raw, mime: "image/jpeg", version: op.version},
		{raw: []byte("<svg onload='x()'/>"), mime: "image/png", version: op.version},
		{raw: []byte("%PDF-1.6\n/JS (x)\n%%EOF"), mime: "application/pdf", version: op.version},
	} {
		bad.method, bad.path = op.method, op.path
		bad.expect(f, 400)
	}
	size := op
	size.raw = make([]byte, 8<<20+1)
	size.expect(f, 413)
	eq(t, len(rows(f.get(filesURL))), 0)

	added := op.expect(f, 201)
	eq(t, added.Header().Get("Cache-Control"), "private, no-store")
	out := Decode(added.Body.String())
	eq(t, out["used_bytes"], len(op.raw))
	eq(t, out["used_count"], 1)
	eq(t, f.get("/transactions/1/history")["total"], 2)
	eq(t, out["max_file_bytes"], 8<<20)
	eq(t, rows(out)[0].(object)["size_bytes"], len(op.raw))
	version := filesVersion(out)
	if version == op.version || strings.Contains(added.Body.String(), "content_base64") {
		t.Fatal("version or privacy error")
	}
	op.expect(f, 409)
	del.expect(f, 400)
	del.version = op.version
	del.expect(f, 409)
	del.version = version
	f.request("DELETE", "/transactions/1", nil, 409, "")
	f.request("POST", "/transactions/batch-delete", object{"ids": []int{1}, "base_versions": object{"1": version}}, 409, "")
	edit := tx("expense", 110, "2026-03-03")
	edit["base_updated_at"] = op.version
	f.request("PUT", "/transactions/1", edit, 409, "")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 9890)
	eq(t, f.get("/accounts/logs")["total"], 1)
	eq(t, rows(f.get("/transactions"))[0].(object)["file_count"], 1)

	got := get.expect(f, 200)
	eq(t, got.Header().Get("Content-Type"), "application/octet-stream")
	eq(t, got.Header().Get("Content-Disposition"), `attachment; filename="receipt-1.png"`)
	eq(t, got.Header().Get("Cache-Control"), "private, no-store")
	eq(t, got.Header().Get("X-Content-Type-Options"), "nosniff")
	eq(t, got.Header().Get("Content-Security-Policy"), "sandbox; default-src 'none'")
	if !bytes.Equal(got.Body.Bytes(), op.raw) {
		t.Fatal("original changed")
	}
	other := f.create("/transactions", tx("income", 1, "2026-03-03"))
	filesRequest{method: "GET", path: "/transactions/2/files/1"}.expect(f, 404)
	filesRequest{method: "DELETE", path: "/transactions/2/files/1", version: Str(other["updated_at"])}.expect(f, 404)
	removed := Decode(del.expect(f, 200).Body.String())
	if filesVersion(removed) == version || len(rows(removed)) != 0 {
		t.Fatal("delete did not advance version")
	}
	get.expect(f, 404)
	eq(t, f.get("/transactions/1/history")["total"], 3)
	eq(t, rows(f.get("/transactions"))[0].(object)["file_count"], 0)
	del.version = filesVersion(removed)
	del.expect(f, 404)
	f.request("DELETE", "/transactions/1", nil, 200, "")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10001)
}

func TestFilesConcurrentAndFull(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	op := filesStart(f)
	var wait, ready sync.WaitGroup
	ready.Add(2)
	var results [2]int
	for i := range results {
		wait.Go(func() {
			ready.Done()
			ready.Wait()
			results[i] = op.send(f).Code
		})
	}
	wait.Wait()
	if results != [2]int{201, 409} && results != [2]int{409, 201} {
		t.Fatalf("versions %v", results)
	}
	for i := 1; i < 8; i++ {
		op.version = filesVersion(f.get(filesURL))
		op.expect(f, 201)
	}
	op.version = filesVersion(f.get(filesURL))
	op.expect(f, 409)
	eq(t, len(rows(f.get(filesURL))), 8)
	eq(t, filesVersion(f.get(filesURL)), op.version)
	eq(t, f.get("/accounts/logs")["total"], 1)
}

func TestFilesPortableBackupAndTamper(t *testing.T) {
	allowParallel(t)
	source := filesFixture(t, "a")
	op := filesStart(source)
	op.expect(source, 201)
	backup := source.get("/backup/export")
	data := backup["data"].(object)
	raw := base64.StdEncoding.EncodeToString(op.raw)
	if strings.Contains(JSON(data["transaction_history"]), raw) || strings.Contains(JSON(data["requests"]), raw) {
		t.Fatal("attachment copied to history or idempotency records")
	}
	file := data["transaction_files"].([]any)[0].(object)
	eq(t, file["content_base64"], raw)
	source.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, source.get("/backup/export")["data"].(object)["transaction_files"], []any{})

	target := filesFixture(t, "b")
	res := target.request("POST", "/backup/restore", backup, 200, "")
	eq(t, res["counts"].(object)["transaction_files"], 1)
	get := filesRequest{method: "GET", path: filesURL + "/1"}
	if !bytes.Equal(get.expect(target, 200).Body.Bytes(), op.raw) {
		t.Fatal("restored file differs")
	}
	injected := []byte("<script>bad</script>")
	for _, patch := range []object{
		{"sha256": strings.Repeat("0", 64)},
		{"content_base64": strings.Repeat("!", len(raw))},
		{"transaction_id": 789},
		{"mime_type": "application/pdf"},
		{"size_bytes": len(injected), "content_base64": base64.StdEncoding.EncodeToString(injected), "sha256": fmt.Sprintf("%x", sha256.Sum256(injected))},
	} {
		bad := Decode(JSON(file))
		for k, v := range patch {
			bad[k] = v
		}
		data["transaction_files"] = []any{bad}
		target.request("POST", "/backup/restore", backup, 400, "")
		if !bytes.Equal(get.expect(target, 200).Body.Bytes(), op.raw) {
			t.Fatal("invalid restore did not roll back")
		}
	}
	delete(data, "transaction_files")
	target.request("POST", "/backup/restore", backup, 200, "")
	get.expect(target, 404)
}

func TestFilesBookIsolation(t *testing.T) {
	allowParallel(t)
	f := filesFixture(t, "a")
	op := filesStart(f)
	op.expect(f, 201)
	book := Str(f.create("/books", object{"name": "测试账本", "kind": "family"})["id"])
	post := func(path string, data object) object {
		t.Helper()
		w := filesRequest{method: "POST", path: path, raw: []byte(JSON(data)), mime: "application/json", book: book}.expect(f, 201)
		return Decode(w.Body.String())
	}
	post("/accounts", object{"type": "cash", "name": "备用金", "initial_balance_cents": 0})
	entry := post("/transactions", tx("expense", 200, "2026-02-01"))
	child := filesRequest{method: "GET", path: filesURL + "/1", book: book}
	child.expect(f, 404)
	upload := op
	upload.book, upload.version, upload.raw = book, Str(entry["updated_at"]), filesPNG(t, 201)
	upload.expect(f, 201)
	parent := filesRequest{method: "GET", path: child.path}
	if !bytes.Equal(child.expect(f, 200).Body.Bytes(), upload.raw) || !bytes.Equal(parent.expect(f, 200).Body.Bytes(), op.raw) {
		t.Fatal("book contents mixed")
	}
	for _, role := range []string{"viewer", "editor"} {
		invite := post("/books/invites", object{"name": role, "role": role})
		member := &fixture{r: f.r, t: t}
		member.token = Str(member.request("POST", "/books/join", object{"code": invite["code"]}, 200, "")["token"])
		child.expect(member, 403)
		upload.expect(member, 403)
		filesRequest{method: "GET", path: filesURL, book: book}.expect(member, 403)
		filesRequest{method: "DELETE", path: child.path, book: book, version: op.version}.expect(member, 403)
	}
}

func TestFilesStaticPDFDownload(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	op := filesStart(f)
	// A one-page PDF with an ordinary xref table and a blank page.
	var doc bytes.Buffer
	doc.WriteString("%PDF-1.4\n")
	var offsets []int
	for i, dict := range []string{
		"/Type /Catalog /Pages 2 0 R",
		"/Type /Pages /Count 1 /Kids [3 0 R]",
		"/Type /Page /Parent 2 0 R /Resources <<>> /MediaBox [0 0 200 200]",
	} {
		offsets = append(offsets, doc.Len())
		fmt.Fprintf(&doc, "%d 0 obj\n<< %s >>\nendobj\n", i+1, dict)
	}
	start := doc.Len()
	doc.WriteString("xref\n0 4\n0000000000 65535 f \n")
	for _, offset := range offsets {
		fmt.Fprintf(&doc, "%010d 00000 n \n", offset)
	}
	fmt.Fprintf(&doc, "trailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n%d\n%%%%EOF\n", start)
	op.raw, op.mime = doc.Bytes(), "application/pdf"
	out := Decode(op.expect(f, 201).Body.String())
	eq(t, rows(out)[0].(object)["mime_type"], op.mime)
	got := filesRequest{method: "GET", path: filesURL + "/1"}.expect(f, 200)
	eq(t, got.Header().Get("Content-Type"), "application/octet-stream")
	eq(t, got.Header().Get("Content-Disposition"), `attachment; filename="receipt-1.pdf"`)
	if !bytes.Equal(got.Body.Bytes(), doc.Bytes()) {
		t.Fatal("original PDF changed")
	}
}

func TestFilesConcurrentTransactionDeletion(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	add := filesStart(f)
	remove := filesRequest{method: "DELETE", path: "/transactions/1", version: add.version}
	var ready, done sync.WaitGroup
	ready.Add(2)
	var added, removed int
	done.Go(func() { ready.Done(); ready.Wait(); added = add.send(f).Code })
	done.Go(func() { ready.Done(); ready.Wait(); removed = remove.send(f).Code })
	done.Wait()
	get := filesRequest{method: "GET", path: filesURL + "/1"}
	switch {
	case added == 201 && removed == 409:
		get.expect(f, 200)
		eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 9890)
	case added == 404 && removed == 200:
		get.expect(f, 404)
		eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
	default:
		t.Fatalf("upload %d and delete %d", added, removed)
	}
}
