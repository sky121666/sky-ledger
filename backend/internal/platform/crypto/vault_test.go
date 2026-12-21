package crypto

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"strings"
	"testing"
)

func testHexKey(t *testing.T) string {
	t.Helper()
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(b)
}

func TestVaultLifecycle(t *testing.T) {
	disabled, err := NewVault("")
	if err != nil || disabled.Enabled() {
		t.Fatalf("expected disabled vault, got %v %v", disabled, err)
	}
	if got, err := disabled.Encrypt("plain"); err != nil || got != "plain" {
		t.Fatalf("disabled encrypt: %q %v", got, err)
	}
	if got, err := disabled.Decrypt("plain"); err != nil || got != "plain" {
		t.Fatalf("disabled decrypt plaintext: %q %v", got, err)
	}
	if _, err := NewVault("too-short"); !errors.Is(err, ErrInvalidKey) {
		t.Fatalf("expected ErrInvalidKey, got %v", err)
	}

	v, err := NewVault(testHexKey(t))
	if err != nil || !v.Enabled() {
		t.Fatalf("expected enabled vault: %v", err)
	}
	enc, err := v.Encrypt("sk-secret-1234")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(enc, Prefix) || strings.Contains(enc, "sk-secret-1234") {
		t.Fatalf("unexpected ciphertext: %q", enc)
	}
	// Idempotent against double encryption.
	encAgain, err := v.Encrypt(enc)
	if err != nil || encAgain != enc {
		t.Fatalf("double encryption changed ciphertext: %q vs %q (%v)", encAgain, enc, err)
	}
	dec, err := v.Decrypt(enc)
	if err != nil || dec != "sk-secret-1234" {
		t.Fatalf("decrypt mismatch: %q %v", dec, err)
	}
	// Plaintext legacy value passes through.
	legacy, err := v.Decrypt("legacy-plaintext")
	if err != nil || legacy != "legacy-plaintext" {
		t.Fatalf("legacy decrypt mismatch: %q %v", legacy, err)
	}
	// Ciphertext fails clearly without key or with wrong key.
	if _, err := disabled.Decrypt(enc); !errors.Is(err, ErrKeyRequired) {
		t.Fatalf("expected ErrKeyRequired, got %v", err)
	}
	other, err := NewVault(testHexKey(t))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := other.Decrypt(enc); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("expected ErrDecrypt, got %v", err)
	}
}
