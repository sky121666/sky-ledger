package ops

import (
	"context"
	"database/sql"
	"net"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func init() { addRemoteRoutes(registerRemote) }

func registerRemote(a httpx.API) {
	dialer := net.Dialer{Timeout: 5 * time.Second}
	mountRemote(a, remoteNetwork{lookup: net.DefaultResolver.LookupNetIP, dial: dialer.DialContext})
}

func mountRemote(a httpx.API, net remoteNetwork) {
	route := func(api httpx.API, method, path string, handler httpx.Handler) {
		api.WithLimit(12<<10).Route(method, "/backup/remote/"+path, func(c *httpx.C) (any, error) {
			c.Header("Cache-Control", "no-store")
			if auth.SessionID(c.Context) == 0 {
				return nil, errs.Forbidden("仅账本所有者可管理远端备份")
			}
			if !c.DB.Vault().Enabled() {
				return nil, errs.Conflict("请先在账本服务器配置 LEDGER_ENCRYPTION_KEY 并妥善保管")
			}
			return handler(c)
		})
	}
	route(a, "GET", "config", getRemote)
	route(a, "PUT", "config", saveRemote)
	route(a, "DELETE", "config", disconnectRemote)
	for _, op := range []string{"test", "list", "upload", "preview", "restore"} {
		// Network I/O never runs inside a DB transaction. Acquire the selected
		// book's writer and recheck owner only after verification completes.
		route(a.ReadOnly(), "POST", op, func(c *httpx.C) (any, error) {
			return remoteOperation(c, a.DB, net, op)
		})
	}
}

type remoteInput struct {
	remoteVersion
	Name    string `json:"name"`
	Token   string `json:"token"`
	Confirm bool   `json:"confirm"`
}

func remoteOperation(c *httpx.C, root *db.DB, network remoteNetwork, op string) (any, error) {
	input, err := httpx.Bind[remoteInput](c)
	if err != nil {
		return nil, err
	}
	settings, err := loadRemote(c)
	if err != nil {
		return nil, err
	}
	if input.Revision == "" || settings.Revision != input.Revision {
		return nil, remoteChanged
	}
	book := currentBook(c)
	var file remoteFile
	if op == "restore" || op == "preview" {
		var ok bool
		if file, ok = parseRemoteFile(book, input.Name, 0); !ok {
			return nil, errs.BadRequest("无效的备份文件名或账本不匹配")
		}
	}
	if op == "restore" {
		if !input.Confirm || input.Token == "" {
			return nil, errs.BadRequest("请先预览并明确确认恢复")
		}
		if err = checkRemotePreview(c, input); err != nil {
			return nil, err
		}
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 50*time.Second)
	defer cancel()
	store, err := network.connect(ctx, settings)
	if err != nil {
		return nil, err
	}
	defer store.client.CloseIdleConnections()
	switch op {
	case "test", "list":
		items, err := store.list(book)
		if err != nil {
			return nil, err
		}
		if op == "test" {
			return httpx.OK()
		}
		return httpx.Items(items, nil)
	case "upload":
		raw, err := remoteSnapshot(c)
		if err != nil {
			return nil, err
		}
		item, data, err := sealRemote(c.DB.Vault(), book, c.Now, raw)
		if err != nil {
			return nil, err
		}
		if err = auth.Recheck(c.Context, root.RO); err != nil {
			return nil, err
		}
		var valid bool
		if err = c.Q.QueryRow("select exists(select 1 from remote_backup_config where id=1 and revision=?)", input.Revision).Scan(&valid); err != nil {
			return nil, err
		}
		if !valid {
			return nil, remoteChanged
		}
		_, err = store.call("PUT", item.Name, nil, data, 0)
		return item, err
	}
	data, err := store.call("GET", file.Name, nil, nil, archiveLimit)
	if err != nil {
		return nil, err
	}
	file.Size = int64(len(data))
	raw, err := openRemote(c.DB.Vault(), book, file, data)
	if err != nil {
		return nil, err
	}
	if op == "preview" {
		return previewRemote(c, root, input, file, raw)
	}
	counts, err := restoreRemote(c, root, input, raw)
	return gin.H{"counts": counts}, err
}

func remoteSnapshot(c *httpx.C) ([]byte, error) {
	opts := &sql.TxOptions{ReadOnly: true}
	if c.DB.Driver() == db.DriverPostgres {
		opts.Isolation = sql.LevelRepeatableRead
	}
	tx, err := c.DB.RO.BeginTx(c.Request.Context(), opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	view := *c
	view.Q = tx
	return exportArchive(&view)
}

func remoteWrite(c *httpx.C, root *db.DB, fn func(*httpx.C) error) error {
	return c.DB.WithTx(c.Request.Context(), func(tx *db.Tx) error {
		var identity db.Query = tx
		if root != c.DB {
			identity = root.RO
		}
		if err := auth.Recheck(c.Context, identity); err != nil {
			return err
		}
		view := *c
		view.Q = tx
		return fn(&view)
	})
}
