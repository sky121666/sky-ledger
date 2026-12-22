package ops

import (
	"bytes"
	"testing"
	"time"

	"sky-ledger/internal/platform/httpx"
)

func TestRemotePreviewRejectsInvalidArchiveShape(t *testing.T) {
	f := makeRemoteFixture(t, "s3")
	if _, err := f.d.RW.Exec("insert into providers(name,base_url,model) values('fixture','https://model.invalid','sample')"); err != nil {
		t.Fatal(err)
	}
	c := &httpx.C{DB: f.d, Q: f.d.RO, Now: time.Now()}
	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	file := remoteFile{Time: c.Stamp()}
	for _, sample := range []struct {
		name, from, to string
	}{
		{"unknown field", `"book_id":`, `"unexpected":[],"book_id":`},
		{"null account row", `"accounts":[`, `"accounts":[null,`},
		{"null image row", `"images":[]`, `"images":[null]`},
		{"null ignore rule", `"duplicate_ignore_rules":[]`, `"duplicate_ignore_rules":[null]`},
		{"provider key", `"providers":[{`, `"providers":[{"api_key":"supplied",`},
		{"null provider key", `"providers":[{`, `"providers":[{"api_key":null,`},
	} {
		t.Run(sample.name, func(t *testing.T) {
			invalid := bytes.Replace(raw, []byte(sample.from), []byte(sample.to), 1)
			if bytes.Equal(raw, invalid) {
				t.Fatal("fixture field missing")
			}
			if _, err := inspectRemote(c, file, invalid); err != remoteCorrupt {
				t.Fatalf("preview accepted an archive the restore decoder rejects: %v", err)
			}
		})
	}
}
