package ops

import (
	"context"
	"crypto/x509"
	"net/http"
	"testing"
	"time"
)

func TestRemoteS3ListSignature(t *testing.T) {
	// Fixed SigV4 fixture computed independently with Python hmac/hashlib.
	// Includes a pagination token with '+', '/', space, '=' and '?'.
	const endpoint = "https://example.com/fixture-bucket?continuation-token=x%2By%2F%20%3D%3F&list-type=2&max-keys=1000&prefix=path%2Fledger%2Fsky-v1-main-"
	req, err := http.NewRequest("GET", endpoint, nil)
	if err != nil {
		t.Fatal(err)
	}
	s := remoteSettings{remoteConfig: remoteConfig{Region: "us-east-1"}, Username: remoteTestUser, Secret: remoteTestSecret}
	signRemoteS3(req, nil, s, time.Date(2026, 12, 22, 0, 11, 22, 0, time.UTC))
	const expected = "AWS4-HMAC-SHA256 Credential=fixtureUser/20261222/us-east-1/s3/aws4_request, " +
		"SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=70d798099719e3305c2db9c39cd81fab5dfba9337cdb91e31eb63c1a20970670"
	if req.Header.Get("Authorization") != expected {
		t.Fatal("unexpected SigV4 list signature")
	}
}

func TestRemoteTransportRejectsUntrustedTLSAndRedirects(t *testing.T) {
	f := makeRemoteFixture(t, "webdav")
	settings := f.settings
	settings.Private = false
	if _, err := f.network.connect(context.Background(), settings); err != remoteDenied {
		t.Fatalf("private storage without explicit consent: %v", err)
	}
	untrusted := f.network
	untrusted.roots = x509.NewCertPool()
	store, err := untrusted.connect(context.Background(), f.settings)
	if err != nil {
		t.Fatal(err)
	}
	defer store.client.CloseIdleConnections()
	if _, err = store.list("main"); err != remoteUnavailable {
		t.Fatalf("did not reject untrusted TLS: %v", err)
	}
	f.mu.Lock()
	f.override = func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/other", http.StatusTemporaryRedirect)
	}
	f.mu.Unlock()
	f.send("POST", "test", map[string]string{"revision": f.configure()}, 400)
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.requests != 1 {
		t.Fatalf("expected one verified request, got %d", f.requests)
	}
}
