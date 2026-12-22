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
	if _, err := f.d.RW.Exec("insert into asset_rates(currency,rate_e8,rate_on,source,version) values('USD',710000000,'2026-12-01','manual',1)"); err != nil {
		t.Fatal(err)
	}
	c := &httpx.C{DB: f.d, Q: f.d.RO, Now: time.Now()}
	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	file := remoteFile{Time: c.Stamp()}
	if counts, err := inspectRemote(c, file, raw); err != nil || counts["asset_rates"] != 1 {
		t.Fatalf("valid export: counts=%v err=%v", counts, err)
	}
	for _, sample := range []struct {
		name, from, to string
	}{
		{"unknown base column", `"providers":[{`, `"providers":[{"unexpected":1,`},
		{"missing base column", `"model":"sample",`, ``},
		{"invalid base id", `"id":1,`, `"id":0,`},
		{"unknown extension column", `"asset_rates":[{`, `"asset_rates":[{"unexpected":1,`},
		{"invalid extension type", `"rate_e8":710000000`, `"rate_e8":"710000000"`},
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
