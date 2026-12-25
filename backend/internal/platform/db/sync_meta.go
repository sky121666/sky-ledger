package db

import (
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

type SyncChange struct {
	Seq           int64  `json:"seq"`
	EntityType    string `json:"entity_type"`
	EntityID      int64  `json:"entity_id"`
	ClientKey     string `json:"client_key"`
	Op            string `json:"op"`
	PayloadJSON   string `json:"payload_json"`
	UpdatedAt     string `json:"updated_at"`
	ActorDeviceID string `json:"actor_device_id"`
}

func SyncEpoch(q Query) (string, error) {
	var epoch string
	if err := q.QueryRow("select book_epoch from sync_meta where id=1").Scan(&epoch); err != nil {
		return "", err
	}
	if epoch == "" {
		return "", errors.New("empty book epoch")
	}
	return epoch, nil
}

// RotateSyncEpoch must run inside the same transaction that replaces or clears
// business data so clients detect the reset via 409 reset_required.
func RotateSyncEpoch(q Query) error {
	if _, err := q.Exec("delete from sync_changes"); err != nil {
		return err
	}
	result, err := q.Exec("update sync_meta set book_epoch=? where id=1", rand.Text())
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return errors.New("missing sync meta")
	}
	return err
}

func AppendSyncChange(q Query, ch SyncChange) (int64, error) {
	if strings.TrimSpace(ch.EntityType) == "" {
		return 0, errors.New("empty sync entity_type")
	}
	if ch.Op != "upsert" && ch.Op != "delete" {
		return 0, fmt.Errorf("invalid sync op: %q", ch.Op)
	}
	if strings.TrimSpace(ch.PayloadJSON) == "" {
		ch.PayloadJSON = "{}"
	}
	if strings.TrimSpace(ch.UpdatedAt) == "" {
		ch.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	const stmt = `insert into sync_changes(entity_type,entity_id,client_key,op,payload_json,updated_at,actor_device_id) values(?,?,?,?,?,?,?)`
	if IsPostgres(q) {
		var seq int64
		if err := q.QueryRow(stmt+" returning seq", ch.EntityType, ch.EntityID, ch.ClientKey, ch.Op, ch.PayloadJSON, ch.UpdatedAt, ch.ActorDeviceID).Scan(&seq); err != nil {
			return 0, err
		}
		return seq, nil
	}
	res, err := q.Exec(stmt, ch.EntityType, ch.EntityID, ch.ClientKey, ch.Op, ch.PayloadJSON, ch.UpdatedAt, ch.ActorDeviceID)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func LatestSyncSeq(q Query) (int64, error) {
	var seq int64
	if err := q.QueryRow("select coalesce(max(seq),0) from sync_changes").Scan(&seq); err != nil {
		return 0, err
	}
	return seq, nil
}

func isSyncUIDTable(table string) bool {
	return slices.Contains(syncUIDTables, table) || slices.Contains(syncUIDTablesV11, table)
}

func EnsureSyncUID(q Query, table string, id int64) (string, error) {
	if !isSyncUIDTable(table) {
		return "", fmt.Errorf("unsupported sync_uid table: %q", table)
	}
	var uid string
	if err := q.QueryRow("select sync_uid from "+table+" where id=?", id).Scan(&uid); err != nil {
		return "", err
	}
	if uid != "" {
		return uid, nil
	}
	uid = rand.Text()
	if _, err := q.Exec("update "+table+" set sync_uid=? where id=? and sync_uid=''", uid, id); err != nil {
		return "", err
	}
	if err := q.QueryRow("select sync_uid from "+table+" where id=?", id).Scan(&uid); err != nil {
		return "", err
	}
	return uid, nil
}

func BackfillSyncUIDs(q Query) error {
	if err := backfillSyncUIDTables(q, syncUIDTables); err != nil {
		return err
	}
	return backfillSyncUIDTables(q, syncUIDTablesV11)
}

func backfillSyncUIDTables(q Query, tables []string) error {
	for _, table := range tables {
		rows, err := q.Query("select id from " + table + " where sync_uid='' order by id")
		if err != nil {
			return err
		}
		var ids []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			ids = append(ids, id)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, id := range ids {
			if _, err := q.Exec("update "+table+" set sync_uid=? where id=? and sync_uid=''", rand.Text(), id); err != nil {
				return err
			}
		}
	}
	return nil
}
