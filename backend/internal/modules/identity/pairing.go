package identity

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const (
	pairingTTL       = 3 * time.Minute
	maxPairingCodes  = 16
	pairingCodeBytes = 16
)

type pairingEntry struct {
	hash      [32]byte
	expiresAt time.Time
}

type pairingStore struct {
	mu      sync.Mutex
	entries []pairingEntry
}

type pairRequest struct {
	Code       string `json:"code"`
	DeviceName string `json:"device_name"`
	Platform   string `json:"platform"`
}

func newPairingStore() *pairingStore {
	return &pairingStore{entries: make([]pairingEntry, 0, maxPairingCodes)}
}

func (s *pairingStore) pruneLocked(now time.Time) {
	keep := s.entries[:0]
	for _, entry := range s.entries {
		if entry.expiresAt.After(now) {
			keep = append(keep, entry)
		}
	}
	s.entries = keep
}

func (s *pairingStore) create(now time.Time) (string, time.Time, error) {
	var raw [pairingCodeBytes]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", time.Time{}, errs.Internal("无法生成配对码")
	}
	code := hex.EncodeToString(raw[:])
	expiresAt := now.UTC().Add(pairingTTL)
	entry := pairingEntry{hash: sha256.Sum256([]byte(code)), expiresAt: expiresAt}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(now)
	if len(s.entries) >= maxPairingCodes {
		oldest := 0
		for i := 1; i < len(s.entries); i++ {
			if s.entries[i].expiresAt.Before(s.entries[oldest].expiresAt) {
				oldest = i
			}
		}
		s.entries = append(s.entries[:oldest], s.entries[oldest+1:]...)
	}
	s.entries = append(s.entries, entry)
	return code, expiresAt, nil
}

func (s *pairingStore) consume(code string, now time.Time) bool {
	trimmed := strings.TrimSpace(code)
	if trimmed == "" {
		return false
	}
	sum := sha256.Sum256([]byte(trimmed))

	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(now)
	matchIdx := -1
	for i, entry := range s.entries {
		if subtle.ConstantTimeCompare(entry.hash[:], sum[:]) == 1 {
			matchIdx = i
		}
	}
	if matchIdx < 0 {
		return false
	}
	s.entries = append(s.entries[:matchIdx], s.entries[matchIdx+1:]...)
	return true
}

func createPairingCode(c *httpx.C, store *pairingStore) (any, error) {
	if err := activeOwner(c); err != nil {
		return nil, err
	}
	code, expiresAt, err := store.create(c.Now)
	if err != nil {
		return nil, err
	}
	c.Header("Cache-Control", "no-store")
	return gin.H{
		"code":       code,
		"expires_at": expiresAt.Format(time.RFC3339),
	}, nil
}

func pairLogin(c *httpx.C, k auth.Key, store *pairingStore) (any, error) {
	b, err := httpx.Bind[pairRequest](c)
	if err != nil {
		return nil, err
	}
	name, platform, err := deviceInfo(credentials{DeviceName: b.DeviceName, Platform: b.Platform}, c.Request.UserAgent())
	if err != nil {
		return nil, err
	}
	if !store.consume(b.Code, c.Now) {
		return nil, errs.Unauthorized("配对码无效或已过期")
	}
	var u Profile
	var token string
	err = c.DB.WithTx(c.Request.Context(), func(tx *db.Tx) error {
		epoch, txErr := lockOwner(tx)
		if txErr != nil {
			if errors.Is(txErr, sql.ErrNoRows) {
				return errs.Unauthorized("账本尚未初始化")
			}
			return txErr
		}
		u, txErr = db.One[Profile](tx, "select id,username,display_name,created_at from users")
		if txErr != nil {
			return txErr
		}
		token, txErr = issue(c, k, tx, epoch, name, platform)
		return txErr
	})
	if err != nil {
		return nil, err
	}
	c.Header("Cache-Control", "no-store")
	return gin.H{"user": u, "token": token}, nil
}
