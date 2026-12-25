package db

import (
	"errors"
	"path/filepath"
	"testing"
)

func TestSQLiteV10SyncMetaAndUIDBackfill(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v10.db")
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
	epoch, err := SyncEpoch(d.RO)
	if err != nil || epoch == "" {
		t.Fatalf("missing sync epoch: %q %v", epoch, err)
	}
	var uid string
	if err := d.RO.QueryRow("select sync_uid from accounts where name='旧账户'").Scan(&uid); err != nil || uid == "" {
		t.Fatalf("expected backfilled account sync_uid, got %q err=%v", uid, err)
	}
	uid2, err := EnsureSyncUID(d.RW, "accounts", 1)
	if err != nil || uid2 != uid {
		t.Fatalf("EnsureSyncUID changed existing uid: %q != %q (err=%v)", uid2, uid, err)
	}
	if _, err := EnsureSyncUID(d.RW, "users", 1); err == nil {
		t.Fatal("expected error for unsupported table")
	}

	seq1, err := AppendSyncChange(d.RW, SyncChange{
		EntityType:    "accounts",
		EntityID:      1,
		ClientKey:     uid,
		Op:            "upsert",
		PayloadJSON:   `{"id":1}`,
		ActorDeviceID: "dev-1",
	})
	if err != nil || seq1 <= 0 {
		t.Fatalf("AppendSyncChange failed: seq=%d err=%v", seq1, err)
	}
	latest, err := LatestSyncSeq(d.RO)
	if err != nil || latest != seq1 {
		t.Fatalf("LatestSyncSeq=%d want=%d err=%v", latest, seq1, err)
	}

	// Aborted rotation must preserve epoch and sync_changes.
	abort := errors.New("abort rotation")
	err = d.WithTx(t.Context(), func(tx *Tx) error {
		if err := RotateSyncEpoch(tx); err != nil {
			return err
		}
		if nextEpoch, err := SyncEpoch(tx); err != nil || nextEpoch == epoch {
			return errors.New("epoch did not rotate in tx")
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatalf("unexpected tx err: %v", err)
	}
	if after, err := SyncEpoch(d.RO); err != nil || after != epoch {
		t.Fatalf("aborted rotation changed epoch: %q != %q err=%v", after, epoch, err)
	}
	if latestAfterAbort, err := LatestSyncSeq(d.RO); err != nil || latestAfterAbort != seq1 {
		t.Fatalf("aborted rotation cleared sync_changes: %d err=%v", latestAfterAbort, err)
	}

	// Committed rotation must rotate epoch and clear sync_changes.
	if err := d.WithTx(t.Context(), func(tx *Tx) error { return RotateSyncEpoch(tx) }); err != nil {
		t.Fatal(err)
	}
	rotated, err := SyncEpoch(d.RO)
	if err != nil || rotated == "" || rotated == epoch {
		t.Fatalf("committed rotation failed: old=%q new=%q err=%v", epoch, rotated, err)
	}
	if latestAfterRotate, err := LatestSyncSeq(d.RO); err != nil || latestAfterRotate != 0 {
		t.Fatalf("expected latest_seq=0 after rotate, got %d err=%v", latestAfterRotate, err)
	}
}
