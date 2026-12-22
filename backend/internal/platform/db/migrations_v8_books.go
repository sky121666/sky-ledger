package db

func init() {
	registerV8("books", applyBooksV8, "!books", "!+book_members")
}

// The primary book is implicit. An empty store has no rows, even in the
// metadata tables, so it remains a valid target for whole-store migrations.
func applyBooksV8(tx *Tx) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS books(
			id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32),
			name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('personal','family','work','other')),
			created_at TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS book_members(
			id ` + V8ID(tx) + `,
			book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
			name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
			invite_hash TEXT UNIQUE, session_hash TEXT UNIQUE,
			created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
			CHECK((invite_hash IS NULL) <> (session_hash IS NULL)))`,
		`CREATE INDEX IF NOT EXISTS members_by_book ON book_members(book_id,id)`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
