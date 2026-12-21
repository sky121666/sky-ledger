package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"strings"
)

// Prefix marks AES-256-GCM encrypted values stored in the database.
const Prefix = "enc:v1:"

var (
	ErrInvalidKey  = errors.New("LEDGER_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)")
	ErrKeyRequired = errors.New("LEDGER_ENCRYPTION_KEY is required to decrypt stored secrets")
	ErrDecrypt     = errors.New("failed to decrypt stored secret")
)

// Vault provides optional AES-256-GCM encryption at rest for provider and notification secrets.
type Vault struct {
	aead cipher.AEAD
}

// NewVault returns a nil Vault when hexKey is empty (plaintext compatibility mode).
func NewVault(hexKey string) (*Vault, error) {
	trimmed := strings.TrimSpace(hexKey)
	if trimmed == "" {
		return nil, nil
	}
	raw, err := hex.DecodeString(trimmed)
	if err != nil || len(raw) != 32 {
		return nil, ErrInvalidKey
	}
	block, err := aes.NewCipher(raw)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Vault{aead: aead}, nil
}

func (v *Vault) Enabled() bool {
	return v != nil && v.aead != nil
}

func IsEncrypted(s string) bool {
	return strings.HasPrefix(s, Prefix)
}

func (v *Vault) Encrypt(plain string) (string, error) {
	if plain == "" || !v.Enabled() || IsEncrypted(plain) {
		return plain, nil
	}
	nonce := make([]byte, v.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := v.aead.Seal(nonce, nonce, []byte(plain), nil)
	return Prefix + base64.StdEncoding.EncodeToString(sealed), nil
}

func (v *Vault) Decrypt(stored string) (string, error) {
	if stored == "" || !IsEncrypted(stored) {
		return stored, nil
	}
	if !v.Enabled() {
		return "", ErrKeyRequired
	}
	encoded := strings.TrimPrefix(stored, Prefix)
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", ErrDecrypt
	}
	ns := v.aead.NonceSize()
	if len(data) < ns {
		return "", ErrDecrypt
	}
	plain, err := v.aead.Open(nil, data[:ns], data[ns:], nil)
	if err != nil {
		return "", ErrDecrypt
	}
	return string(plain), nil
}
