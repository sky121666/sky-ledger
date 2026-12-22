package ops

import (
	"bytes"
	"encoding/json"
	"strings"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// V1 channel exports only contain empty placeholders for these credentials.
const channelCredentials = "webhook_url secret corp_secret password app_secret push_token device_key bearer_token custom_headers"

// A backup may not redirect a local credential to another destination, change
// the account it authenticates, or relax its transport restrictions. Secret
// URLs themselves can never be supplied via an archive.
const channelTargetFields = "mode server_url smtp_host smtp_port username use_tls allow_private_ip method " +
	"from_addr to_addrs corp_id agent_id to_user bridge_provider uid app_id open_id template_id jump_url"

func validateChannelTargets(q db.Query, requested []notifications.BackupChannel) error {
	if len(requested) == 0 {
		return nil
	}
	byID := make(map[int64]notifications.BackupChannel, len(requested))
	for _, ch := range requested {
		if _, duplicate := byID[ch.ID]; duplicate {
			return errs.Invalid()
		}
		byID[ch.ID] = ch
	}
	local, err := notifications.ExportBackupChannels(q)
	if err != nil {
		return err
	}
	for _, current := range local {
		next, ok := byID[current.ID]
		if !ok || next.Type != current.Type {
			continue
		}
		if err = checkChannelTarget(current.Config, next.Config); err != nil {
			return err
		}
	}
	return nil
}

func checkChannelTarget(current, next map[string]any) error {
	hasCredential := false
	for k := range current {
		if httpx.In(k, channelCredentials) {
			hasCredential = true
			break
		}
	}
	if !hasCredential {
		return nil
	}
	for _, k := range strings.Fields(channelTargetFields) {
		// Local JSON numbers can be float64, while the strict backup decoder
		// retains json.Number. Compare their JSON representations.
		a, err := json.Marshal(current[k])
		if err != nil {
			return err
		}
		b, err := json.Marshal(next[k])
		if err != nil || !bytes.Equal(a, b) {
			return errs.BadRequest("通知通道目标已变化，不能沿用本机密钥")
		}
	}
	return nil
}
