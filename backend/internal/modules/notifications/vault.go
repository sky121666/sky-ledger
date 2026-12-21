package notifications

import (
	"context"
	"encoding/json"

	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

func encryptConfigSecrets(q db.Query, cfg map[string]any) (map[string]any, error) {
	v := db.VaultOf(q)
	if !v.Enabled() || cfg == nil {
		return cfg, nil
	}
	out := make(map[string]any, len(cfg))
	for k, val := range cfg {
		if secretKeys[k] {
			if s, ok := val.(string); ok && s != "" && !crypto.IsEncrypted(s) {
				enc, err := v.Encrypt(s)
				if err != nil {
					return nil, err
				}
				out[k] = enc
				continue
			}
		}
		out[k] = val
	}
	return out, nil
}

func decryptConfigSecrets(q db.Query, cfg map[string]any) (map[string]any, error) {
	v := db.VaultOf(q)
	if cfg == nil {
		return map[string]any{}, nil
	}
	for k := range secretKeys {
		s, ok := cfg[k].(string)
		if !ok || !crypto.IsEncrypted(s) {
			continue
		}
		dec, err := v.Decrypt(s)
		if err != nil {
			return nil, err
		}
		cfg[k] = dec
	}
	return cfg, nil
}

// EncryptPlaintextSecrets encrypts any legacy plaintext secrets inside notification_channels.config in place.
func EncryptPlaintextSecrets(ctx context.Context, d *db.DB) error {
	v := d.Vault()
	if !v.Enabled() {
		return nil
	}
	return d.WithTx(ctx, func(tx *db.Tx) error {
		rows, err := tx.Query("select id,config from notification_channels order by id")
		if err != nil {
			return err
		}
		type item struct {
			id  int64
			raw string
		}
		var pending []item
		for rows.Next() {
			var it item
			if err = rows.Scan(&it.id, &it.raw); err != nil {
				_ = rows.Close()
				return err
			}
			pending = append(pending, it)
		}
		err = rows.Err()
		_ = rows.Close()
		if err != nil {
			return err
		}
		for _, it := range pending {
			cfg := map[string]any{}
			if err = json.Unmarshal([]byte(it.raw), &cfg); err != nil {
				continue
			}
			changed := false
			for k := range secretKeys {
				if s, ok := cfg[k].(string); ok && s != "" && !crypto.IsEncrypted(s) {
					changed = true
					break
				}
			}
			if !changed {
				continue
			}
			encCfg, err := encryptConfigSecrets(tx, cfg)
			if err != nil {
				return err
			}
			encoded, err := json.Marshal(encCfg)
			if err != nil {
				return err
			}
			if _, err = tx.Exec("update notification_channels set config=? where id=?", string(encoded), it.id); err != nil {
				return err
			}
		}
		return nil
	})
}
