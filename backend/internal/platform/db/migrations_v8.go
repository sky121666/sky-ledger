package db

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

type featureV8 struct {
	key    string
	apply  func(*Tx) error
	tables []string
}

type registryV8 struct {
	features              []featureV8
	all, serial, business []string
}

var extensionsV8 registryV8
var registrationErrV8 error
var tableNameV8 = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)

// registerV8 runs only in init. Report registration errors when opening the
// database, before either driver performs DDL (even on an existing V8 store).
func registerV8(key string, apply func(*Tx) error, tables ...string) {
	if registrationErrV8 != nil {
		return
	}
	registrationErrV8 = extensionsV8.add(featureV8{key, apply, slices.Clone(tables)})
	if registrationErrV8 == nil {
		AllTables, SerialTables = extensionsV8.all, extensionsV8.serial
	}
}

// Sort groups by key, preserving parent-before-child order within each group.
// ! excludes a table from business exports and wipes, + marks a serial id.
// Both are still included in full database migrations.
func (r *registryV8) add(feature featureV8) error {
	i, found := slices.BinarySearchFunc(r.features, feature.key, func(f featureV8, key string) int {
		return strings.Compare(f.key, key)
	})
	if found || feature.key == "" || feature.apply == nil {
		return fmt.Errorf("invalid or duplicate V8 migration: %q", feature.key)
	}
	next := registryV8{
		features: slices.Insert(slices.Clone(r.features), i, feature),
		all:      slices.Clone(tablesV7),
		serial:   slices.Clone(serialTablesV7),
	}
	for _, f := range next.features {
		for _, spec := range f.tables {
			raw, private := strings.CutPrefix(spec, "!")
			name, serial := strings.CutPrefix(raw, "+")
			if !tableNameV8.MatchString(name) || slices.Contains(next.all, name) ||
				name == "ledger_schema_meta" || name == "ledger_import_meta" || name == "sync_meta" || name == "sync_changes" || name == "schema_migrations" || strings.HasPrefix(name, "sqlite_") {
				return fmt.Errorf("invalid or duplicate V8 table in %s: %q", f.key, spec)
			}
			next.all = append(next.all, name)
			if serial {
				next.serial = append(next.serial, name)
			}
			if !private {
				next.business = append(next.business, name)
			}
		}
	}
	*r = next
	return nil
}

// BusinessTablesV8 returns only the new business tables in insertion order.
func BusinessTablesV8() []string { return slices.Clone(extensionsV8.business) }

// V8ID supplies the full column definition following an auto-incrementing id.
func V8ID(tx *Tx) string {
	if IsPostgres(tx) {
		return "BIGSERIAL PRIMARY KEY"
	}
	return "INTEGER PRIMARY KEY AUTOINCREMENT"
}

func applyV8(tx *Tx) error {
	for _, f := range extensionsV8.features {
		if err := f.apply(tx); err != nil {
			return fmt.Errorf("%s: %w", f.key, err)
		}
	}
	return nil
}

// CreateBookForMigration switches this PostgreSQL transaction to a new child
// schema. The caller must finish primary-book work first. Neither the schema nor
// its contents survive a rollback. Never fall back to the primary search path.
func CreateBookForMigration(tx *Tx, id string) error {
	if !IsPostgres(tx) {
		return fmt.Errorf("book migration requires PostgreSQL")
	}
	schema, err := BookPostgresSchema(id)
	if err != nil {
		return err
	}
	if _, err := tx.Exec("CREATE SCHEMA " + schema); err != nil {
		return err
	}
	if _, err := tx.Exec("SET LOCAL search_path TO " + schema); err != nil {
		return err
	}
	return migratePostgres(tx)
}
