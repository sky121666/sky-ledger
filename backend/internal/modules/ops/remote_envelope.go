package ops

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"strings"
	"time"

	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

var remoteCorrupt = errs.BadRequest("备份完整性校验失败，请检查文件、账本及原服务器加密密钥")

// The wrapped key travels with the file. Recreating the connection or moving
// the file does not require the old database, credentials or config revision.
func remoteKeyPrefix(book, stamp string) string {
	return "sky-remote:archive:v1:" + book + ":" + stamp + "\n"
}

func remoteCipher(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, remoteCorrupt
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func sealRemote(v *crypto.Vault, book string, when time.Time, raw []byte) (remoteFile, []byte, error) {
	return sealRemoteWithin(v, book, when, raw, archiveLimit)
}

func sealRemoteWithin(v *crypto.Vault, book string, when time.Time, raw []byte, limit int) (remoteFile, []byte, error) {
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return remoteFile{}, nil, err
	}
	wrapped, err := v.Encrypt(remoteKeyPrefix(book, when.UTC().Format(time.RFC3339)) + string(key[:]))
	if err != nil || !crypto.IsEncrypted(wrapped) {
		return remoteFile{}, nil, errs.Internal("无法加密备份")
	}
	aead, err := remoteCipher(key[:])
	if err != nil {
		return remoteFile{}, nil, err
	}
	total := len(wrapped) + 1 + len(raw) + aead.Overhead()
	if total > limit {
		return remoteFile{}, nil, archiveTooLarge
	}
	header := append(make([]byte, 0, total), wrapped...)
	header = append(header, '\n')
	data := aead.Seal(header, nil, raw, []byte(wrapped))
	digest := remoteDigest(data)
	name := remoteFilePrefix(book) + when.UTC().Format(remoteClock) + "-" + digest + ".sky"
	file, ok := parseRemoteFile(book, name, int64(len(data)))
	if !ok {
		return remoteFile{}, nil, errs.Invalid()
	}
	return file, data, nil
}

func openRemote(v *crypto.Vault, book string, file remoteFile, data []byte) ([]byte, error) {
	if remoteDigest(data) != file.SHA {
		return nil, remoteCorrupt
	}
	head, body, ok := bytes.Cut(data, []byte{'\n'})
	if !ok || len(head) > 512 || !crypto.IsEncrypted(string(head)) {
		return nil, remoteCorrupt
	}
	plain, err := v.Decrypt(string(head))
	key, matched := strings.CutPrefix(plain, remoteKeyPrefix(book, file.Time))
	if err != nil || !matched {
		return nil, remoteCorrupt
	}
	aead, err := remoteCipher([]byte(key))
	if err != nil {
		return nil, remoteCorrupt
	}
	raw, err := aead.Open(body[:0], nil, body, head)
	if err != nil {
		return nil, remoteCorrupt
	}
	return raw, nil
}

func inspectRemote(c *httpx.C, file remoteFile, raw []byte) (map[string]int, error) {
	var b backup
	if decodeArchive(bytes.NewReader(raw), &b) != nil || string(b.BookID) != currentBook(c) || b.ExportedAt != file.Time ||
		validateArchive(b) != nil || validateArchiveRows(c.Q, b) != nil {
		return nil, remoteCorrupt
	}
	counts := map[string]int{"inventory_images": len(b.Images), "duplicate_ignore_rules": len(b.DuplicateIgnoreRules)}
	// A legacy omission is resolved against local data under the preview lock.
	if b.NotificationChannels != nil {
		counts["notification_channels"] = len(b.NotificationChannels)
	}
	for table, rows := range b.Data {
		counts[table] = len(rows)
	}
	return counts, nil
}
