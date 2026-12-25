package main

import (
	"bytes"
	"encoding/base64"
	"net/http/httptest"
	"testing"
)

func TestInventoryImageBookScopedValidation(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, second := s.createBook("family")
	put := func(f *fixture, value byte) []byte {
		t.Helper()
		img := filesPNG(t, value)
		item := f.create("/inventory/items", object{"name": "咖啡", "unit": "盒"})
		eq(t, item["id"], 1)
		f.request("PUT", "/inventory/items/1/image", object{"image_base64": base64.StdEncoding.EncodeToString(img)}, 200, "")
		return img
	}
	mainData, otherData := put(s.fixture, 1), put(second, 2)
	get := func(f *fixture, token, etag string, status int, expected []byte) string {
		t.Helper()
		req := httptest.NewRequest("GET", "/api/v1/inventory/items/1/image", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("If-None-Match", etag)
		rec := httptest.NewRecorder()
		f.r.ServeHTTP(rec, req)
		eq(t, rec.Code, status)
		if status == 401 {
			eq(t, rec.Header().Get("ETag"), "")
			return ""
		}
		eq(t, rec.Header().Get("Cache-Control"), "private, no-store")
		if !bytes.Equal(rec.Body.Bytes(), expected) {
			t.Fatal("wrong inventory image payload")
		}
		return rec.Header().Get("ETag")
	}
	first := get(s.fixture, s.token, "", 200, mainData)
	other := get(second, s.token, first, 200, otherData)
	if first == "" || other == "" || first == other {
		t.Fatal("two different images shared a validator")
	}
	eq(t, get(second, s.token, other, 304, nil), other)
	get(s.fixture, "invalid", first, 401, nil)
}
