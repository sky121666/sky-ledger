package db

func init() { registerV8("devices", applyDevicesV8, "!+auth_sessions") }

func applyDevicesV8(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS auth_sessions (
		id ` + V8ID(tx) + `,
		user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		epoch BIGINT NOT NULL,
		token_hash TEXT NOT NULL UNIQUE,
		key_tag TEXT NOT NULL,
		device_name TEXT NOT NULL,
		platform TEXT NOT NULL,
		created_at TEXT NOT NULL,
		last_active_at TEXT NOT NULL,
		last_sync_at TEXT,
		expires_at TEXT NOT NULL
	)`)
	return err
}
