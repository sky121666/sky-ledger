package db

func init() { registerV8("remote", applyRemoteV8, "!remote_backup_config") }

func applyRemoteV8(tx *Tx) error {
	_, err := tx.Exec(`create table if not exists remote_backup_config (
		id integer primary key check (id=1),
		revision text not null,
		sealed text not null,
		preview_hash text not null default '',
		source_digest text not null default '',
		preview_until bigint not null default 0
	)`)
	return err
}
