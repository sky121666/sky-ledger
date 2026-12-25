package serverapp

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

const localSyncStateFile = "local_sync_state.json"

type LocalSyncStatus struct {
	Enabled       bool   `json:"enabled"`
	Configured    bool   `json:"configured"`
	State         string `json:"state"`
	RemoteURL     string `json:"remote_url"`
	BookID        string `json:"book_id"`
	BookEpoch     string `json:"book_epoch"`
	LastPulledSeq int64  `json:"last_pulled_seq"`
	LastPushedSeq int64  `json:"last_pushed_seq"`
	PendingCount  int64  `json:"pending_count"`
	ConflictCount int64  `json:"conflict_count"`
	LastSyncedAt  string `json:"last_synced_at"`
	LastError     string `json:"last_error"`
}

type LocalSyncConflict struct {
	TransactionID int64  `json:"transaction_id,omitempty"`
	Message       string `json:"message"`
}

type LocalSyncRunResult struct {
	Status    LocalSyncStatus     `json:"status"`
	Pushed    int                 `json:"pushed"`
	Pulled    int                 `json:"pulled"`
	Conflicts []LocalSyncConflict `json:"conflicts"`
}

type LocalSyncConfigRequest struct {
	RemoteURL   string `json:"remote_url"`
	Token       string `json:"token"`
	PairingLink string `json:"pairing_link"`
	BookID      string `json:"book_id"`
	Enabled     bool   `json:"enabled"`
}

type entityIDMap struct {
	Accounts     map[int64]int64 `json:"accounts,omitempty"`
	Categories   map[int64]int64 `json:"categories,omitempty"`
	Tags         map[int64]int64 `json:"tags,omitempty"`
	Budgets      map[int64]int64 `json:"budgets,omitempty"`
	Transactions map[int64]int64 `json:"transactions,omitempty"`
}

func (m *entityIDMap) ensure() {
	if m.Accounts == nil {
		m.Accounts = map[int64]int64{}
	}
	if m.Categories == nil {
		m.Categories = map[int64]int64{}
	}
	if m.Tags == nil {
		m.Tags = map[int64]int64{}
	}
	if m.Budgets == nil {
		m.Budgets = map[int64]int64{}
	}
	if m.Transactions == nil {
		m.Transactions = map[int64]int64{}
	}
}

func (m *entityIDMap) clear() {
	m.Accounts = map[int64]int64{}
	m.Categories = map[int64]int64{}
	m.Tags = map[int64]int64{}
	m.Budgets = map[int64]int64{}
	m.Transactions = map[int64]int64{}
}

func (m entityIDMap) clone() entityIDMap {
	out := entityIDMap{
		Accounts:     maps.Clone(m.Accounts),
		Categories:   maps.Clone(m.Categories),
		Tags:         maps.Clone(m.Tags),
		Budgets:      maps.Clone(m.Budgets),
		Transactions: maps.Clone(m.Transactions),
	}
	out.ensure()
	return out
}

func (m *entityIDMap) table(entityType string) map[int64]int64 {
	m.ensure()
	switch entityType {
	case "accounts":
		return m.Accounts
	case "categories":
		return m.Categories
	case "tags":
		return m.Tags
	case "budgets":
		return m.Budgets
	case "transactions":
		return m.Transactions
	default:
		return nil
	}
}

func (m *entityIDMap) remoteID(entityType string, localID int64) (int64, bool) {
	t := m.table(entityType)
	if t == nil || localID <= 0 {
		return 0, false
	}
	v, ok := t[localID]
	return v, ok && v > 0
}

func (m *entityIDMap) localID(entityType string, remoteID int64) (int64, bool) {
	t := m.table(entityType)
	if t == nil || remoteID <= 0 {
		return 0, false
	}
	for lID, rID := range t {
		if rID == remoteID {
			return lID, true
		}
	}
	return 0, false
}

func (m *entityIDMap) bind(entityType string, localID, remoteID int64) {
	t := m.table(entityType)
	if t == nil || localID <= 0 || remoteID <= 0 {
		return
	}
	for k, v := range t {
		if v == remoteID && k != localID {
			delete(t, k)
		}
	}
	t[localID] = remoteID
}

func (m *entityIDMap) unbindLocal(entityType string, localID int64) {
	if t := m.table(entityType); t != nil {
		delete(t, localID)
	}
}

type localSyncState struct {
	Enabled        bool             `json:"enabled"`
	RemoteURL      string           `json:"remote_url"`
	TokenEnc       string           `json:"token_enc"`
	BookID         string           `json:"book_id"`
	BookEpoch      string           `json:"book_epoch"`
	DeviceID       string           `json:"device_id"`
	LastPulledSeq  int64            `json:"last_pulled_seq"`
	LastPushedSeq  int64            `json:"last_pushed_seq"`
	LastSyncedAt   string           `json:"last_synced_at"`
	ConflictCount  int64            `json:"conflict_count"`
	LastError      string           `json:"last_error"`
	IDMap          entityIDMap      `json:"id_map"`
	TxBaseVersions map[int64]string `json:"tx_base_versions,omitempty"`
}

func (s *localSyncState) ensure() {
	if s.BookID == "" {
		s.BookID = "main"
	}
	if s.DeviceID == "" {
		s.DeviceID = "desktop-" + rand.Text()
	}
	s.IDMap.ensure()
	if s.TxBaseVersions == nil {
		s.TxBaseVersions = map[int64]string{}
	}
}

func (s localSyncState) clone() localSyncState {
	s.IDMap = s.IDMap.clone()
	s.TxBaseVersions = maps.Clone(s.TxBaseVersions)
	s.ensure()
	return s
}

func (s *localSyncState) configured() bool {
	return s.RemoteURL != "" && s.TokenEnc != ""
}

func loadLocalSyncState(dir string) (localSyncState, error) {
	var st localSyncState
	path := filepath.Join(dir, localSyncStateFile)
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		st.ensure()
		return st, nil
	}
	if err != nil {
		return st, err
	}
	if err := json.Unmarshal(data, &st); err != nil {
		return st, err
	}
	st.ensure()
	return st, nil
}

func saveLocalSyncState(dir string, st localSyncState) error {
	st.ensure()
	raw, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "."+localSyncStateFile+"-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if runtime.GOOS != "windows" {
		if err = f.Chmod(0600); err != nil {
			_ = f.Close()
			return err
		}
	}
	_, err = f.Write(raw)
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, localSyncStateFile))
}

func encryptSyncToken(v *crypto.Vault, plain string) (string, error) {
	plain = strings.TrimSpace(plain)
	if plain == "" {
		return "", nil
	}
	if v == nil || !v.Enabled() {
		return "", errors.New("本地加密密钥未启用")
	}
	return v.Encrypt(plain)
}

func decryptSyncToken(v *crypto.Vault, enc string) (string, error) {
	enc = strings.TrimSpace(enc)
	if enc == "" {
		return "", nil
	}
	if v == nil || !v.Enabled() {
		return "", errors.New("本地加密密钥未启用")
	}
	return v.Decrypt(enc)
}

func (e *localSyncEngine) bookStore(ctx context.Context, bookID string) (*db.DB, error) {
	if bookID == "" || bookID == "main" || e.storeForBook == nil {
		return e.root, nil
	}
	return e.storeForBook(ctx, bookID)
}

func (e *localSyncEngine) pendingCount(ctx context.Context, bookID string, lastPushedSeq int64) int64 {
	store, err := e.bookStore(ctx, bookID)
	if err != nil {
		return 0
	}
	var n int64
	_ = store.RO.QueryRowContext(ctx, "select count(*) from sync_changes where seq>?", lastPushedSeq).Scan(&n)
	return n
}

func (e *localSyncEngine) buildStatus(ctx context.Context, st localSyncState, syncing bool) LocalSyncStatus {
	configured := st.configured()
	pending := int64(0)
	if configured && st.Enabled {
		pending = e.pendingCount(ctx, st.BookID, st.LastPushedSeq)
	}
	stateStr := "unconfigured"
	if configured && st.Enabled {
		switch {
		case syncing:
			stateStr = "syncing"
		case st.LastError != "":
			stateStr = "error"
		case st.ConflictCount > 0:
			stateStr = "conflict"
		case pending > 0:
			stateStr = "pending"
		default:
			stateStr = "synced"
		}
	}
	return LocalSyncStatus{
		Enabled:       st.Enabled,
		Configured:    configured,
		State:         stateStr,
		RemoteURL:     st.RemoteURL,
		BookID:        st.BookID,
		BookEpoch:     st.BookEpoch,
		LastPulledSeq: st.LastPulledSeq,
		LastPushedSeq: st.LastPushedSeq,
		PendingCount:  pending,
		ConflictCount: st.ConflictCount,
		LastSyncedAt:  st.LastSyncedAt,
		LastError:     st.LastError,
	}
}
