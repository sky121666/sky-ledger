package db

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBookStoreFilesAndScopes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "空 格?#.db")
	root, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, name := range []string{"main", "../outside", "abc", strings.Repeat("X", 32), strings.Repeat("d", 31) + ";"} {
		if _, err := BookPostgresSchema(name); err == nil {
			t.Fatalf("accepted unsafe schema ID %q", name)
		}
		if _, err := OpenBook(t.Context(), root, name, true); err == nil {
			t.Fatalf("accepted unsafe file ID %q", name)
		}
	}
	const id = "0123456789abcdef0123456789abcdef"
	if schema, err := BookPostgresSchema(id); err != nil || schema != "ledger_book_"+id {
		t.Fatalf("unexpected schema %q: %v", schema, err)
	}
	if _, err := OpenBook(t.Context(), root, id, false); err == nil {
		t.Fatal("opened a missing book")
	}
	child, err := OpenBook(t.Context(), root, id, true)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Close()
	if _, err := OpenBook(t.Context(), root, id, true); err == nil {
		t.Fatal("overwrote a book")
	}
	for _, store := range []*DB{root, child} {
		for _, table := range []string{"books", "book_members", "preferences", "users", "accounts", "transactions"} {
			var count int
			if err := store.RO.QueryRow("select count(*) from " + table).Scan(&count); err != nil || count != 0 {
				t.Fatalf("unexpected seed in %s: %d / %v", table, count, err)
			}
		}
	}
	info, err := os.Stat(filepath.Join(path+".books", id+".db"))
	if err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatalf("insecure or missing child store: %v / %v", info, err)
	}
	if _, err = child.RW.Exec("insert into tags(name) values('子库')"); err != nil {
		t.Fatal(err)
	}
	reader, err := OpenSQLiteBookReadOnly(t.Context(), root, id)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	var name string
	if err := reader.RO.QueryRow("select name from tags").Scan(&name); err != nil || name != "子库" {
		t.Fatalf("unexpected child data: %q / %v", name, err)
	}
	if _, err := reader.RO.Exec("delete from tags"); err == nil {
		t.Fatal("migration source was writable")
	}
	var count int
	if err := root.RO.QueryRow("select count(*) from tags").Scan(&count); err != nil || count != 0 {
		t.Fatalf("parent was modified: %d / %v", count, err)
	}
}
