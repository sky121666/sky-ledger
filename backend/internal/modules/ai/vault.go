package ai

import (
	"context"

	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

func encryptProviderKey(q db.Query, plain string) (string, error) {
	v := db.VaultOf(q)
	if !v.Enabled() || plain == "" {
		return plain, nil
	}
	return v.Encrypt(plain)
}

func decryptProvider(q db.Query, p *Provider) error {
	v := db.VaultOf(q)
	if p == nil || p.APIKey == "" {
		return nil
	}
	if !crypto.IsEncrypted(p.APIKey) {
		return nil
	}
	dec, err := v.Decrypt(p.APIKey)
	if err != nil {
		return err
	}
	p.APIKey = dec
	return nil
}

// EncryptPlaintextSecrets migrates any legacy plaintext AI provider API keys in place.
func EncryptPlaintextSecrets(ctx context.Context, d *db.DB) error {
	v := d.Vault()
	if !v.Enabled() {
		return nil
	}
	return d.WithTx(ctx, func(tx *db.Tx) error {
		rows, err := db.Select[Provider](tx, "select * from providers order by id")
		if err != nil {
			return err
		}
		for _, p := range rows {
			if p.APIKey == "" || crypto.IsEncrypted(p.APIKey) {
				continue
			}
			enc, err := v.Encrypt(p.APIKey)
			if err != nil {
				return err
			}
			if _, err = tx.Exec("update providers set api_key=? where id=?", enc, p.ID); err != nil {
				return err
			}
		}
		return nil
	})
}
