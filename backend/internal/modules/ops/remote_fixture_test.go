package ops

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

const remoteTestUser = "fixtureUser"
const remoteTestSecret = "enc:v1:fixtureDummy"
const remoteTestKey auth.Key = "fixture-only-session-signing-key"

type remoteFixture struct {
	t        *testing.T
	d        *db.DB
	router   *gin.Engine
	token    string
	settings remoteSettings
	network  remoteNetwork
	mu       sync.Mutex
	childID  string
	objects  map[string][]byte
	requests int
	override func(http.ResponseWriter, *http.Request)
}

func remoteTestNetwork(t *testing.T, server *httptest.Server) remoteNetwork {
	roots := x509.NewCertPool()
	roots.AddCert(server.Certificate())
	return remoteNetwork{
		roots: roots,
		lookup: func(_ context.Context, _, host string) ([]netip.Addr, error) {
			if host != "example.com" {
				return nil, fmt.Errorf("unexpected mock hostname")
			}
			return []netip.Addr{netip.MustParseAddr("10.2.3.4")}, nil
		},
		dial: func(ctx context.Context, network, addr string) (net.Conn, error) {
			if addr != "10.2.3.4:443" {
				t.Error("expected validated numeric address")
				return nil, remoteDenied
			}
			return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
		},
	}
}

// A configured PostgreSQL run uses disposable book schemas, never the shared
// public tables. In SQLite each child is a separate file under its test root.
func remoteTestStore(t *testing.T, root *db.DB) (*db.DB, string) {
	t.Helper()
	if root == nil {
		dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
		if dsn == "" {
			d, err := db.Open(":memory:")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { d.Close() })
			return d, "main"
		}
		var err error
		root, err = db.OpenPostgresReadOnly(dsn)
		if err != nil {
			t.Fatal(err)
		}
		defer root.Close()
	}
	var seed [16]byte
	if _, err := rand.Read(seed[:]); err != nil {
		t.Fatal(err)
	}
	id := hex.EncodeToString(seed[:])
	d, err := db.OpenBook(t.Context(), root, id, true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if d.Driver() == db.DriverPostgres {
		schema, err := db.BookPostgresSchema(id)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := d.RW.Exec("drop schema " + schema + " cascade"); err != nil {
				t.Error(err)
			}
		})
	}
	return d, id
}

func makeRemoteFixture(t *testing.T, kind string) *remoteFixture {
	t.Helper()
	d, _ := remoteTestStore(t, nil)
	v, err := crypto.NewVault(strings.Repeat("cd", 32))
	if err != nil {
		t.Fatal(err)
	}
	d.SetVault(v)
	f := &remoteFixture{t: t, d: d, router: gin.New(), objects: map[string][]byte{}}
	f.settings = remoteSettings{remoteConfig: remoteConfig{Kind: kind, Endpoint: "https://example.com/dav/", Private: true}, Username: remoteTestUser, Secret: remoteTestSecret}
	if kind == "s3" {
		f.settings.Endpoint = "https://example.com"
		f.settings.Bucket = "fixture-bucket"
		f.settings.Region = "us-east-1"
		f.settings.Prefix = "path/ledger"
	}
	ts := httptest.NewTLSServer(http.HandlerFunc(f.serve))
	t.Cleanup(ts.Close)
	f.network = remoteTestNetwork(t, ts)
	a := httpx.API{RouterGroup: f.router.Group("/api/v1"), DB: d}
	identity.Register(a, remoteTestKey, auth.NewLimiter(3, time.Minute))
	a.Check = remoteTestKey.Valid
	a.Route("GET", "/backup/export", export)
	a.Route("POST", "/backup/clear-data", clearData)
	mountRemote(a, f.network)
	init := f.send("POST", "/auth/init", gin.H{"username": "fixture", "password": "Dummy777!"}, 201)
	f.token = init["token"].(string)
	if _, err = d.RW.Exec("insert into accounts(name,type,initial_balance_cents,balance_cents) values('private account','bank',9007199254740993,9007199254740993)"); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *remoteFixture) send(method, path string, body any, status int) gin.H {
	f.t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		f.t.Fatal(err)
	}
	if !strings.HasPrefix(path, "/") {
		path = "/backup/remote/" + path
	}
	req := httptest.NewRequest(method, "https://ledger.test/api/v1"+path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	if f.token != "" {
		req.Header.Set("Authorization", "Bearer "+f.token)
	}
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), remoteTestSecret) || strings.Contains(rec.Body.String(), remoteTestUser) {
		f.t.Fatalf("%s leaked a credential", path)
	}
	var out gin.H
	if json.Unmarshal(rec.Body.Bytes(), &out) != nil || rec.Code != status {
		f.t.Fatalf("%s %s: got %d expected %d error=%v", method, path, rec.Code, status, out["error"])
	}
	if strings.HasPrefix(path, "/backup/remote/") && rec.Code == 200 && rec.Header().Get("Cache-Control") != "no-store" {
		f.t.Fatal("cacheable remote response")
	}
	return out
}

func (f *remoteFixture) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests++
	if f.override != nil {
		f.override(w, r)
		return
	}
	path := r.URL.Path
	book := "main"
	if f.childID != "" && (strings.Contains(path, f.childID) || strings.Contains(r.URL.Query().Get("prefix"), f.childID)) {
		book = f.childID
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		w.WriteHeader(400)
		return
	}
	if f.settings.Kind == "webdav" {
		user, pw, ok := r.BasicAuth()
		if !ok || user != remoteTestUser || pw != remoteTestSecret {
			w.WriteHeader(401)
			return
		}
		if r.Method == "PROPFIND" && path == "/dav/" && r.Header.Get("Depth") == "1" && bytes.Contains(body, []byte("getcontentlength")) {
			w.WriteHeader(207)
			fmt.Fprint(w, `<D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`)
			for key, data := range f.objects {
				fmt.Fprintf(w, `<D:response><D:href>%s</D:href><D:propstat><D:prop><D:getcontentlength>%d</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`, key, len(data))
			}
			fmt.Fprint(w, "</D:multistatus>")
			return
		}
		if !strings.HasPrefix(path, "/dav/sky-v1-"+book+"-") {
			w.WriteHeader(404)
			return
		}
	} else {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential="+remoteTestUser+"/") ||
			!strings.Contains(r.Header.Get("Authorization"), "/us-east-1/s3/aws4_request") || r.Header.Get("X-Amz-Content-Sha256") != remoteDigest(body) {
			w.WriteHeader(403)
			return
		}
		if path == "/fixture-bucket" && r.Method == "GET" && r.URL.Query().Get("list-type") == "2" && r.URL.Query().Get("prefix") == "path/ledger/sky-v1-"+book+"-" {
			if r.URL.Query().Get("continuation-token") != "x+y/ =?" {
				fmt.Fprint(w, `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>x+y/ =?</NextContinuationToken></ListBucketResult>`)
				return
			}
			fmt.Fprint(w, `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated>`)
			for key, data := range f.objects {
				fmt.Fprintf(w, `<Contents><Key>%s</Key><Size>%d</Size></Contents>`, strings.TrimPrefix(key, "/fixture-bucket/"), len(data))
			}
			fmt.Fprint(w, "</ListBucketResult>")
			return
		}
		if !strings.HasPrefix(path, "/fixture-bucket/path/ledger/sky-v1-"+book+"-") {
			w.WriteHeader(404)
			return
		}
	}
	if r.Method == "PUT" {
		f.objects[path] = body
		w.WriteHeader(201)
		return
	}
	if data, ok := f.objects[path]; ok && r.Method == "GET" {
		w.Write(data)
		return
	}
	w.WriteHeader(404)
}

func (f *remoteFixture) configure() string {
	f.t.Helper()
	cfg := f.send("PUT", "config", f.settings, 200)
	f.settings.Revision = cfg["revision"].(string)
	return f.settings.Revision
}

func (f *remoteFixture) file(name string, fn func([]byte) []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for k, data := range f.objects {
		if k == "/dav/"+name || k == "/fixture-bucket/path/ledger/"+name {
			f.objects[k] = fn(data)
			return
		}
	}
	f.t.Fatal("missing mock upload")
}
