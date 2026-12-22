package db

func init() {
	registerV8("files", applyFilesV8, "+transaction_files")
}

func applyFilesV8(tx *Tx) error {
	// No paths or machine-specific encryption keys. Standard Base64 keeps the
	// same business backup and migration representation on both databases.
	for _, sql := range []string{
		`CREATE TABLE IF NOT EXISTS transaction_files (
 id ` + V8ID(tx) + `,
 transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
 size_bytes BIGINT NOT NULL CHECK(size_bytes BETWEEN 1 AND 8388608),
 content_base64 TEXT NOT NULL CHECK(length(content_base64)=4*((size_bytes+2)/3)),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 created_at TEXT NOT NULL)`,
		"CREATE INDEX IF NOT EXISTS transaction_files_parent ON transaction_files(transaction_id,id)",
	} {
		if _, e := tx.Exec(sql); e != nil {
			return e
		}
	}
	return nil
}
