package ops

import (
	"encoding/json"
	"testing"
	"time"

	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func TestArchiveCollectionDecoder(t *testing.T) {
	for _, field := range []string{"notification_channels", "images", "duplicate_ignore_rules"} {
		for _, raw := range []string{
			`{"` + field + `":[],"` + field + `":[]}`,
			`{"` + field + `":[{"unknown":true}]}`,
			`{"` + field + `":{}}`,
		} {
			var b backup
			if json.Unmarshal([]byte(raw), &b) == nil {
				t.Errorf("accepted malformed collection: %s", raw)
			}
		}
	}
}

func TestRemotePreviewAndRestoreChannelCounts(t *testing.T) {
	f := makeRemoteFixture(t, "webdav")
	v := f.configure()
	c := &httpx.C{DB: f.d, Q: f.d.RO, Now: time.Now()}
	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	archive := func() gin.H {
		t.Helper()
		data, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		file, blob, err := sealRemote(f.d.Vault(), "main", c.Now, data)
		if err != nil {
			t.Fatal(err)
		}
		f.mu.Lock()
		f.objects["/dav/"+file.Name] = blob
		f.mu.Unlock()
		return gin.H{"revision": v, "name": file.Name}
	}
	addChannel := func() {
		t.Helper()
		_, err := f.d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,created_at,updated_at)
			values('dingtalk','fixture',1,'[]',-1,?,?)`, c.Stamp(), c.Stamp())
		if err != nil {
			t.Fatal(err)
		}
	}
	check := func(req gin.H, want int) {
		t.Helper()
		preview := f.send("POST", "preview", req, 200)
		req["confirm"], req["token"] = true, preview["token"]
		restored := f.send("POST", "restore", req, 200)
		for stage, response := range map[string]gin.H{"preview": preview, "restore": restored} {
			if got := response["counts"].(map[string]any)["notification_channels"]; got != float64(want) {
				t.Errorf("%s channel count = %v, want %d", stage, got, want)
			}
		}
		var got int
		if err := f.d.RO.QueryRow("select count(*) from notification_channels").Scan(&got); err != nil || got != want {
			t.Fatalf("stored channels = %d, want %d, err=%v", got, want, err)
		}
	}

	addChannel()
	delete(fields, "notification_channels")
	legacy := archive()
	preview := f.send("POST", "preview", legacy, 200)
	legacy["confirm"], legacy["token"] = true, preview["token"]
	addChannel()
	f.send("POST", "restore", legacy, 409)
	check(legacy, 2)
	fields["notification_channels"] = json.RawMessage("[]")
	check(archive(), 0)
	for _, field := range []string{"notification_channels", "images", "duplicate_ignore_rules"} {
		fields[field] = json.RawMessage("null")
		f.send("POST", "preview", archive(), 400)
		delete(fields, field)
	}
}
