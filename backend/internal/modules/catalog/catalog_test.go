package catalog

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func setupCatalogTest(t *testing.T) (*db.DB, *gin.Engine) {
	t.Helper()
	d, err := db.Open(filepath.Join(t.TempDir(), "catalog.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d})
	return d, r
}

func TestSeedAndListCategories(t *testing.T) {
	d, r := setupCatalogTest(t)
	if err := Seed(d.RW); err != nil {
		t.Fatal(err)
	}

	req := func(url string, want int) map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != want {
			t.Fatalf("GET %s: got %d want %d body=%s", url, w.Code, want, w.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}

	all := req("/api/v1/categories", 200)["items"].([]any)
	exp := req("/api/v1/categories?type=expense", 200)["items"].([]any)
	inc := req("/api/v1/categories?type=income", 200)["items"].([]any)
	tags := req("/api/v1/tags", 200)["items"].([]any)
	if len(all) != len(defaultCategories) || len(exp) != 18 || len(inc) != 6 || len(tags) != len(defaultTags) {
		t.Fatalf("unexpected seed counts: all=%d exp=%d inc=%d tags=%d", len(all), len(exp), len(inc), len(tags))
	}
	req("/api/v1/categories?type=transfer", 400)
}

func TestCategoriesAndTagsCRUDAndLinkedDelete(t *testing.T) {
	d, r := setupCatalogTest(t)

	do := func(method, path, body string, want int) []byte {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d body=%s", method, path, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}

	// Category validation error paths.
	do(http.MethodPost, "/api/v1/categories", `{"name":"","type":"expense"}`, 400)
	do(http.MethodPost, "/api/v1/categories", `{"name":"测试","type":"invalid"}`, 400)

	// Create, update, delete category (including color validation).
	do(http.MethodPost, "/api/v1/categories", `{"name":"坏色","type":"expense","color":"not-a-color"}`, 400)
	var cat Category
	if err := json.Unmarshal(do(http.MethodPost, "/api/v1/categories", `{"name":"宠物","type":"expense","icon":"paw-print","color":"#e11d48","sort_order":9}`, 201), &cat); err != nil {
		t.Fatal(err)
	}
	if cat.ID <= 0 || cat.Name != "宠物" || cat.Type != "expense" || cat.Color != "#e11d48" {
		t.Fatalf("unexpected category: %+v", cat)
	}
	var updated Category
	_ = json.Unmarshal(do(http.MethodPut, "/api/v1/categories/"+strconv.FormatInt(cat.ID, 10), `{"name":"毛孩子","color":"amber","sort_order":2}`, 200), &updated)
	if updated.Name != "毛孩子" || updated.SortOrder != 2 || updated.Color != "amber" {
		t.Fatalf("unexpected updated category: %+v", updated)
	}
	do(http.MethodDelete, "/api/v1/categories/"+strconv.FormatInt(cat.ID, 10), "", 200)
	do(http.MethodDelete, "/api/v1/categories/"+strconv.FormatInt(cat.ID, 10), "", 404)

	// Tag validation & linked-transaction delete protection.
	do(http.MethodPost, "/api/v1/tags", `{"name":"   "}`, 400)
	var tag1, tag2 Tag
	_ = json.Unmarshal(do(http.MethodPost, "/api/v1/tags", `{"name":"出差","color":"blue"}`, 201), &tag1)
	_ = json.Unmarshal(do(http.MethodPost, "/api/v1/tags", `{"name":"闲置"}`, 201), &tag2)
	if tag1.Color != "blue" {
		t.Fatalf("expected tag color blue, got %+v", tag1)
	}

	accID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents) values('现金','cash',10000,10000)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.RW.Exec(`insert into transactions(type,amount_cents,account_id,tags,occurred_on,created_at,updated_at)
		values('expense',2500,?,'["出差"]','2026-03-15','','')`, accID); err != nil {
		t.Fatal(err)
	}

	// Linked tag must return 409 Conflict; unlinked tag deletes cleanly.
	do(http.MethodDelete, "/api/v1/tags/"+strconv.FormatInt(tag1.ID, 10), "", 409)
	do(http.MethodDelete, "/api/v1/tags/"+strconv.FormatInt(tag2.ID, 10), "", 200)

	var list struct {
		Items []Tag `json:"items"`
	}
	_ = json.Unmarshal(do(http.MethodGet, "/api/v1/tags", "", 200), &list)
	if len(list.Items) != 1 || list.Items[0].Name != "出差" {
		t.Fatalf("unexpected remaining tags: %+v", list.Items)
	}
}
