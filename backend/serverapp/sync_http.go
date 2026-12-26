package serverapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"runtime"
	"strconv"
	"strings"
	"time"

	modsync "sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

var (
	errSyncResetRequired      = errors.New("sync reset required")
	errSyncRedirectNotAllowed = errors.New("sync redirect not allowed")
)

const (
	maxSyncResponseBytes = 8 << 20
	maxPairResponseBytes = 1 << 20
)

type cloudHTTPError struct {
	Status  int
	Code    string
	Message string
}

func (e *cloudHTTPError) Error() string {
	if e.Status == http.StatusUnauthorized {
		return "云端认证已失效（401），请重新配对或更新令牌"
	}
	if e.Message != "" {
		return fmt.Sprintf("云端同步失败（HTTP %d）：%s", e.Status, e.Message)
	}
	return fmt.Sprintf("云端同步失败（HTTP %d）", e.Status)
}

func sanitizeSyncError(err error) string {
	var httpErr *cloudHTTPError
	if errors.As(err, &httpErr) {
		return httpErr.Error()
	}
	if errors.Is(err, errSyncRedirectNotAllowed) {
		return "云端服务器返回重定向，已拒绝自动跳转"
	}
	if errors.Is(err, context.Canceled) {
		return "同步已取消"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "云端同步超时"
	}
	return "无法连接云端服务器或同步失败"
}

func normalizeRemoteURL(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", errs.BadRequest("远端服务器地址无效，须以 http:// 或 https:// 开头")
	}
	return strings.TrimRight(u.String(), "/"), nil
}

func parsePairingLink(raw string) (string, string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "skyledger" || u.Host != "pair" {
		return "", "", errs.BadRequest("配对链接格式无效，应为 skyledger://pair?server=...&code=...")
	}
	q := u.Query()
	server, err := normalizeRemoteURL(q.Get("server"))
	if err != nil {
		return "", "", errs.BadRequest("配对链接中的服务器地址无效")
	}
	code := strings.TrimSpace(q.Get("code"))
	if code == "" {
		return "", "", errs.BadRequest("配对链接缺少配对码")
	}
	return server, code, nil
}

func exchangePairingCode(ctx context.Context, client *http.Client, serverURL, code string) (string, error) {
	body, err := json.Marshal(map[string]string{
		"code":        code,
		"device_name": "sky账本桌面端",
		"platform":    runtime.GOOS,
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/api/v1/auth/pair", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", errs.BadRequest("无法连接远端服务器进行配对")
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxPairResponseBytes+1))
	if err != nil {
		return "", errs.BadRequest("读取远端配对响应失败")
	}
	if len(raw) > maxPairResponseBytes {
		return "", errs.BadRequest("远端配对响应体过大")
	}
	if resp.StatusCode != http.StatusOK {
		if resp.StatusCode == http.StatusUnauthorized {
			return "", errs.Unauthorized("配对码无效或已过期")
		}
		return "", errs.BadRequest(fmt.Sprintf("配对失败（HTTP %d）", resp.StatusCode))
	}
	var out struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || strings.TrimSpace(out.Token) == "" {
		return "", errs.BadRequest("远端配对响应缺少访问令牌")
	}
	return strings.TrimSpace(out.Token), nil
}

func registerLocalSyncRoutes(r *gin.Engine, books *BookHub, engine *localSyncEngine) {
	a := httpx.API{
		RouterGroup: r.Group("/api/v1", books.guard),
		DB:          books.root,
		Scope: func(c *httpx.C) error {
			if memberOf(c.Context) != nil {
				return errs.Forbidden("仅所有者可管理本地同步")
			}
			return books.key.Valid(c.Context, books.root.RO)
		},
	}
	a = a.ReadOnly()
	a.Route("GET", "/local-sync/status", func(c *httpx.C) (any, error) {
		if engine == nil {
			return LocalSyncStatus{State: "unconfigured"}, nil
		}
		return engine.Status(c.Request.Context()), nil
	})
	a.Route("PUT", "/local-sync/config", func(c *httpx.C) (any, error) {
		if engine == nil {
			return nil, errs.BadRequest("当前非桌面本地模式，不支持本地同步")
		}
		req, err := httpx.Bind[LocalSyncConfigRequest](c)
		if err != nil {
			return nil, err
		}
		return engine.Configure(c.Request.Context(), req)
	})
	a.Route("POST", "/local-sync/run", func(c *httpx.C) (any, error) {
		if engine == nil {
			return nil, errs.BadRequest("当前非桌面本地模式，不支持本地同步")
		}
		res, err := engine.Run(c.Request.Context())
		if err != nil {
			var appErr *errs.AppError
			if errors.As(err, &appErr) {
				return nil, appErr
			}
			return nil, &errs.AppError{Status: http.StatusBadGateway, Code: "sync_failed", Message: sanitizeSyncError(err)}
		}
		return res, nil
	})
}

func localWriteNotifyMiddleware(engine *localSyncEngine) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if engine == nil {
			return
		}
		m := c.Request.Method
		if m != http.MethodPost && m != http.MethodPut && m != http.MethodPatch && m != http.MethodDelete {
			return
		}
		p := c.Request.URL.Path
		if !strings.HasPrefix(p, "/api/v1/") || strings.HasPrefix(p, "/api/v1/local-sync/") || strings.HasPrefix(p, "/api/v1/auth/") {
			return
		}
		if c.Writer.Status() >= 200 && c.Writer.Status() < 300 {
			engine.NotifyLocalWrite()
		}
	}
}

func (e *localSyncEngine) doCloudJSON(ctx context.Context, st localSyncState, token, method, path string, reqBody any, out any) error {
	var bodyReader io.Reader
	if reqBody != nil {
		raw, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, st.RemoteURL+path, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if st.BookID != "" && st.BookID != "main" {
		req.Header.Set("X-Book-ID", st.BookID)
	}
	resp, err := e.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxSyncResponseBytes+1))
	if err != nil {
		return err
	}
	if len(raw) > maxSyncResponseBytes {
		return errors.New("云端同步响应体超过 8MB 限制")
	}
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return errSyncRedirectNotAllowed
	}
	if resp.StatusCode >= 400 {
		var env struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.Unmarshal(raw, &env)
		if resp.StatusCode == http.StatusConflict && env.Error.Code == "reset_required" {
			return errSyncResetRequired
		}
		return &cloudHTTPError{Status: resp.StatusCode, Code: env.Error.Code, Message: env.Error.Message}
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}

func (e *localSyncEngine) fetchCloudStatus(ctx context.Context, st localSyncState, token string) (modsync.StatusResponse, error) {
	var out modsync.StatusResponse
	err := e.doCloudJSON(ctx, st, token, http.MethodGet, "/api/v1/sync/status", nil, &out)
	return out, err
}

func (e *localSyncEngine) pullRemoteChanges(ctx context.Context, store *db.DB, st *localSyncState, token string) (int, error) {
	total := 0
	for {
		q := url.Values{}
		q.Set("since_seq", strconv.FormatInt(st.LastPulledSeq, 10))
		q.Set("limit", strconv.Itoa(syncPullPageSize))
		if st.BookEpoch != "" {
			q.Set("book_epoch", st.BookEpoch)
		}
		var page modsync.PullResponse
		if err := e.doCloudJSON(ctx, *st, token, http.MethodGet, "/api/v1/sync/pull?"+q.Encode(), nil, &page); err != nil {
			return total, err
		}
		if page.BookEpoch != "" {
			st.BookEpoch = page.BookEpoch
		}
		if len(page.Changes) > 0 {
			n, err := applyRemoteChangePage(ctx, store, st, page.Changes)
			if err != nil {
				return total, err
			}
			total += n
		}
		if page.NextSeq > st.LastPulledSeq {
			st.LastPulledSeq = page.NextSeq
		}
		if !page.HasMore || len(page.Changes) == 0 {
			break
		}
	}
	return total, nil
}

func (e *localSyncEngine) failRun(ctx context.Context, st localSyncState, err error) (LocalSyncRunResult, error) {
	st.LastError = sanitizeSyncError(err)
	_ = saveLocalSyncState(e.dataDir, st)
	e.stateMu.Lock()
	e.state = st
	e.stateMu.Unlock()
	return LocalSyncRunResult{Status: e.buildStatus(ctx, st, false), Conflicts: []LocalSyncConflict{}}, err
}

func (e *localSyncEngine) finishRun(ctx context.Context, st localSyncState, pushed, pulled int, conflicts []LocalSyncConflict) (LocalSyncRunResult, error) {
	if conflicts == nil {
		conflicts = []LocalSyncConflict{}
	}
	st.LastError = ""
	st.LastSyncedAt = time.Now().UTC().Format(time.RFC3339)
	st.ConflictCount += int64(len(conflicts))
	if err := saveLocalSyncState(e.dataDir, st); err != nil {
		return LocalSyncRunResult{}, err
	}
	e.stateMu.Lock()
	e.state = st
	e.stateMu.Unlock()
	return LocalSyncRunResult{
		Status:    e.buildStatus(ctx, st, false),
		Pushed:    pushed,
		Pulled:    pulled,
		Conflicts: conflicts,
	}, nil
}
