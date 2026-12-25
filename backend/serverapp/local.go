package serverapp

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

type LocalServer struct {
	URL   string
	close func(context.Context) error
}

func (s *LocalServer) Close(ctx context.Context) error {
	return s.close(ctx)
}

// Publish a fully written file without replacing a concurrent creator's key.
func localSecret(dir, name string) (string, error) {
	path := filepath.Join(dir, name)
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		key := make([]byte, 32)
		if _, err = rand.Read(key); err != nil {
			return "", err
		}
		f, err := os.CreateTemp(dir, "."+name+"-*")
		if err != nil {
			return "", err
		}
		defer os.Remove(f.Name())
		_, err = f.WriteString(hex.EncodeToString(key))
		if err == nil {
			err = f.Sync()
		}
		if err = errors.Join(err, f.Close()); err != nil {
			return "", err
		}
		if err = os.Link(f.Name(), path); err != nil && !errors.Is(err, os.ErrExist) {
			return "", err
		}
		data, err = os.ReadFile(path)
		if err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if decoded, err := hex.DecodeString(string(data)); err != nil || len(decoded) != 32 {
		return "", fmt.Errorf("invalid local key file %s", name)
	}
	return string(data), nil
}

func StartLocal(dataDir string) (*LocalServer, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	jwt, err := localSecret(dataDir, "jwt.secret")
	if err != nil {
		return nil, err
	}
	enc, err := localSecret(dataDir, "encryption.key")
	if err != nil {
		return nil, err
	}
	cfg := config.Config{
		Mode: "release", DBDriver: "sqlite", Path: filepath.Join(dataDir, "ledger.db"),
		Secret: jwt, EncryptionKey: enc,
		TrustedProxies: []string{"127.0.0.1/32", "::1/128"},
		Origins:        []string{"mygo://localhost", "http://mygo.localhost", "https://mygo.localhost", "http://127.0.0.1:*", "http://localhost:*"},
	}
	vault, err := crypto.NewVault(cfg.EncryptionKey)
	if err != nil {
		return nil, err
	}
	d, err := db.Open(cfg.Path)
	if err != nil {
		return nil, err
	}
	d.SetVault(vault)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err = ai.EncryptPlaintextSecrets(ctx, d); err == nil {
		err = notifications.EncryptPlaintextSecrets(ctx, d)
	}
	if err != nil {
		d.Close()
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		d.Close()
		return nil, err
	}
	syncEngine, err := newLocalSyncEngine(dataDir, d, nil)
	if err != nil {
		_ = ln.Close()
		d.Close()
		return nil, err
	}
	router, stopBooks := setupRouterWithLocalSync(d, cfg, syncEngine)
	syncEngine.Start()
	srv := &http.Server{Handler: router, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("local server: %v", err)
		}
	}()
	var once sync.Once
	var closeErr error
	return &LocalServer{URL: "http://" + ln.Addr().String(), close: func(ctx context.Context) error {
		once.Do(func() {
			closeErr = srv.Shutdown(ctx)
			if closeErr != nil {
				closeErr = errors.Join(closeErr, srv.Close())
			}
			syncEngine.Close()
			stopBooks()
			closeErr = errors.Join(closeErr, d.Close())
		})
		return closeErr
	}}, nil
}
