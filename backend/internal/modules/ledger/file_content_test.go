package ledger

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
)

func fileTestPDF(action string) []byte {
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.6\n")
	var offsets []int
	for i, body := range []string{
		"/Type/Catalog /Pages 2 0 R " + action,
		"/Type/Pages /Kids [3 0 R] /Count 1",
		"/Type/Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources <<>>",
	} {
		offsets = append(offsets, buf.Len())
		fmt.Fprintf(&buf, "%d 0 obj\n<< %s >>\nendobj\n", i+1, body)
	}
	start := buf.Len()
	buf.WriteString("xref\n0 4\n0000000000 65535 f \n")
	for _, n := range offsets {
		fmt.Fprintf(&buf, "%010d 00000 n \n", n)
	}
	fmt.Fprintf(&buf, "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", start)
	return buf.Bytes()
}

func TestFilesStaticPDF(t *testing.T) {
	good := fileTestPDF("")
	if err := validateFileContent(good, "application/pdf"); err != nil {
		t.Fatal(err)
	}
	for i, raw := range [][]byte{
		[]byte("%PDF-1.5\nnot an invoice\n%%EOF"), good[:len(good)-5],
		bytes.Replace(good, []byte("xref\n0"), []byte("bad!\n0"), 1),
		append(bytes.Clone(good), []byte("<svg/>")...),
		fileTestPDF("/OpenAction 4 0 R"), fileTestPDF("/JavaScript (x)"), fileTestPDF("/J#53(x)"),
		fileTestPDF("/jAvA#53cript (x)"), fileTestPDF("/#41#41 <<>>"), fileTestPDF("/Launch (x)"),
		fileTestPDF("/EmbeddedFiles 4 0 R"), fileTestPDF("/ObjStm"), fileTestPDF("/#45ncrypt 1 0 R"),
		fileTestPDF("/URI (javascript:x)"), fileTestPDF("/XFA (xml)"), fileTestPDF("<script>bad</script>"),
	} {
		if validateFileContent(raw, "application/pdf") == nil {
			t.Errorf("accepted unsafe or malformed PDF sample %d", i)
		}
	}
}

func TestFilesBitmap(t *testing.T) {
	var jpg, pngData, oversize bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 5, 6))
	if jpeg.Encode(&jpg, img, nil) != nil || png.Encode(&pngData, img) != nil || png.Encode(&oversize, image.NewGray(image.Rect(0, 0, 8193, 1))) != nil {
		t.Fatal("encode fixture")
	}
	webp, err := base64.StdEncoding.DecodeString("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA")
	if err != nil {
		t.Fatal(err)
	}
	for mime, raw := range map[string][]byte{"image/jpeg": jpg.Bytes(), "image/png": pngData.Bytes(), "image/webp": webp} {
		if err := validateFileContent(raw, mime); err != nil {
			t.Errorf("valid %s: %v", mime, err)
		}
		for _, bad := range [][]byte{raw[:len(raw)-2], append(bytes.Clone(raw), []byte("<script>")...), []byte("<svg/>"), fileTestPDF("")} {
			if validateFileContent(bad, mime) == nil {
				t.Errorf("accepted invalid %s", mime)
			}
		}
	}
	// The decoder accepts an extra payload after IEND if an attacker adds a second footer.
	trailing := append(bytes.Clone(pngData.Bytes()), []byte("<script>alert(1)</script>")...)
	trailing = append(trailing, pngData.Bytes()[pngData.Len()-12:]...)
	if validateFileContent(trailing, "image/png") == nil {
		t.Error("accepted script between image footers")
	}
	if validateFileContent(oversize.Bytes(), "image/png") == nil {
		t.Error("accepted oversize image")
	}
}

func TestFilesBackupValidationAndQuota(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	q := d.RW
	if err = ValidateFilesBackup(q); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		"insert into accounts(name,type) values('test','cash')",
		"insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at) values('income',1,1,'2026-01-01','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')",
	} {
		if _, err = q.Exec(sql); err != nil {
			t.Fatal(err)
		}
	}
	add := func(raw []byte, digest string) {
		t.Helper()
		if _, e := q.Exec("insert into transaction_files(transaction_id,mime_type,size_bytes,content_base64,sha256,created_at) values(1,'application/pdf',?,?,?,'2026-01-01T00:00:00Z')",
			len(raw), base64.StdEncoding.EncodeToString(raw), digest); e != nil {
			t.Fatal(e)
		}
	}
	good, bad := fileTestPDF(""), fileTestPDF("/J#53 (x)")
	add(bad, fileChecksum(bad))
	if ValidateFilesBackup(q) == nil {
		t.Fatal("accepted active PDF on restore")
	}
	if _, err = q.Exec("delete from transaction_files"); err != nil {
		t.Fatal(err)
	}
	add(good, strings.Repeat("0", 64))
	if ValidateFilesBackup(q) == nil {
		t.Fatal("accepted wrong digest")
	}
	if _, err = q.Exec("delete from transaction_files"); err != nil {
		t.Fatal(err)
	}
	for range fileCountLimit {
		add(good, fileChecksum(good))
	}
	if err = ValidateFilesBackup(q); err != nil {
		t.Fatal(err)
	}
	remaining := fileBookLimit - len(good)*fileCountLimit
	if fileQuota(q, 1, 1) == nil || fileQuota(q, 2, remaining+1) == nil || fileQuota(q, 2, remaining) != nil {
		t.Fatal("wrong book or transaction quota")
	}
	add(good, fileChecksum(good))
	if ValidateFilesBackup(q) == nil {
		t.Fatal("accepted over-quota backup")
	}
}
