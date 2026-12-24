package serverapp

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestLocalServer(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "local-ledger")
	start := func() *LocalServer {
		s, err := StartLocal(dir)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.Close(context.Background()); err != nil {
				t.Error(err)
			}
		})
		if !strings.HasPrefix(s.URL, "http://127.0.0.1:") {
			t.Fatal(s.URL)
		}
		return s
	}
	s := start()
	client := http.Client{Timeout: 10 * time.Second}
	var token string
	request := func(method, path, body, origin string, status int) map[string]any {
		t.Helper()
		req, err := http.NewRequest(method, s.URL+"/api/v1/"+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != status || resp.Header.Get("Access-Control-Allow-Origin") != origin {
			t.Fatalf("%s: %s, origin %q", path, resp.Status, resp.Header.Get("Access-Control-Allow-Origin"))
		}
		var out map[string]any
		if status != 204 {
			if err = json.NewDecoder(resp.Body).Decode(&out); err != nil {
				t.Fatal(err)
			}
		}
		return out
	}
	health := request("GET", "health", "", "", 200)
	if health["status"] != "ok" || health["db_driver"] != "sqlite" || health["encryption_enabled"] != true {
		t.Fatal(health)
	}
	for _, origin := range []string{"mygo://localhost", "http://mygo.localhost", "https://mygo.localhost"} {
		request("OPTIONS", "transactions", "", origin, 204)
	}
	init := request("POST", "auth/init", `{"username":"Sky","password":"abcdef"}`, "", 201)
	token, _ = init["token"].(string)
	if token == "" {
		t.Fatal("missing token")
	}
	key := func(name string) string {
		path := filepath.Join(dir, name)
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if runtime.GOOS != "windows" && info.Mode().Perm() != 0600 {
			t.Fatal(info.Mode())
		}
		data, err := os.ReadFile(path)
		if err != nil || len(data) != 64 {
			t.Fatalf("%s: %v, length %d", name, err, len(data))
		}
		return string(data)
	}
	jwt, enc := key("jwt.secret"), key("encryption.key")
	if err := s.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
	s = start()
	if jwt == enc || jwt != key("jwt.secret") || enc != key("encryption.key") {
		t.Fatal("keys identical or changed")
	}
	status := request("GET", "auth/status", "", "", 200)
	if status["initialized"] != true || status["authenticated"] != true {
		t.Fatal("session did not survive restart")
	}
}
