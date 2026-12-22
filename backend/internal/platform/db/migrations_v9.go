package db

import (
	"crypto/rand"
	"errors"
)

// Like schema_migrations, this is local database metadata, never copied
// from a business archive or an SQLite source. Seed under the migration
// lock so concurrent previews are pure reads of the same stable revision.
func applyV9(tx *Tx) error {
	if _, err := tx.Exec(`create table ledger_import_meta (
		id integer primary key check(id=1), revision text not null check(length(revision)>0))`); err != nil {
		return err
	}
	_, err := tx.Exec("insert into ledger_import_meta(id,revision) values(1,?)", rand.Text())
	return err
}

func ImportRevision(q Query) (string, error) {
	var revision string
	if err := q.QueryRow("select revision from ledger_import_meta where id=1").Scan(&revision); err != nil {
		return "", err
	}
	if revision == "" {
		return "", errors.New("empty import revision")
	}
	return revision, nil
}

// RotateImportRevision must be part of the same transaction that replaces
// business rows. A failed restore therefore leaves existing previews intact.
func RotateImportRevision(q Query) error {
	result, err := q.Exec("update ledger_import_meta set revision=? where id=1", rand.Text())
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return errors.New("missing import revision")
	}
	return err
}
