package db

import (
	"path/filepath"
	"testing"
)

func TestSQLiteV11ExtendedSyncUIDBackfillAndIndexes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v11.db")
	createLegacySQLite(t, path, 8)
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()

	ver, err := SchemaVersion(d.RO)
	if err != nil || ver != CurrentSchemaVersion {
		t.Fatalf("schema version=%d err=%v want=%d", ver, err, CurrentSchemaVersion)
	}

	// Verify all 9 V11 tables have sync_uid column and partial unique index.
	for _, table := range syncUIDTablesV11 {
		var colCount int
		if err := d.RO.QueryRow("select count(*) from pragma_table_info(?) where name='sync_uid'", table).Scan(&colCount); err != nil || colCount != 1 {
			t.Fatalf("table %s missing sync_uid column: count=%d err=%v", table, colCount, err)
		}
		var idxCount int
		if err := d.RO.QueryRow("select count(*) from sqlite_master where type='index' and name=?", table+"_sync_uid_idx").Scan(&idxCount); err != nil || idxCount != 1 {
			t.Fatalf("table %s missing partial unique index: count=%d err=%v", table, idxCount, err)
		}
	}

	// Insert rows without sync_uid into V11 tables and verify EnsureSyncUID / BackfillSyncUIDs.
	invID, err := Insert(d.RW, "insert into inventory_items(name) values(?)", "纸巾")
	if err != nil {
		t.Fatal(err)
	}
	uid, err := EnsureSyncUID(d.RW, "inventory_items", invID)
	if err != nil || uid == "" {
		t.Fatalf("EnsureSyncUID(inventory_items) failed: uid=%q err=%v", uid, err)
	}
	uid2, err := EnsureSyncUID(d.RW, "inventory_items", invID)
	if err != nil || uid2 != uid {
		t.Fatalf("EnsureSyncUID not idempotent: %q != %q err=%v", uid2, uid, err)
	}

	// Duplicate non-empty sync_uid must violate unique index.
	if _, err := d.RW.Exec("insert into inventory_items(name,sync_uid) values(?,?)", "重复", uid); err == nil {
		t.Fatal("expected unique index violation on duplicate inventory_items.sync_uid")
	}

	// BackfillSyncUIDs fills empty sync_uid across V11 tables.
	tplID, err := Insert(d.RW, "insert into templates(body) values(?)", `{"name":"模板"}`)
	if err != nil {
		t.Fatal(err)
	}
	if err := BackfillSyncUIDs(d.RW); err != nil {
		t.Fatal(err)
	}
	var tplUID string
	if err := d.RO.QueryRow("select sync_uid from templates where id=?", tplID).Scan(&tplUID); err != nil || tplUID == "" {
		t.Fatalf("expected backfilled templates.sync_uid, got %q err=%v", tplUID, err)
	}
}
