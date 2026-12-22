package ops

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type remoteConfig struct {
	Revision string `json:"revision"`
	Kind     string `json:"kind"`
	Endpoint string `json:"endpoint"`
	Bucket   string `json:"bucket"`
	Region   string `json:"region"`
	Prefix   string `json:"prefix"`
	Private  bool   `json:"allow_private_ip"`
}

// Only remoteConfig may be returned over HTTP. Bind credentials, destination,
// private-network consent, book and revision together in one encrypted record.
type remoteSettings struct {
	remoteConfig
	Username string `json:"username"`
	Secret   string `json:"secret"`
}

var (
	remoteHost    = regexp.MustCompile(`^[a-zA-Z0-9.-]+$`)
	remoteBucket  = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
	remoteRegion  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	remotePrefix  = regexp.MustCompile(`^[a-zA-Z0-9/_.-]{0,512}$`)
	remoteKey     = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,256}$`)
	remoteChanged = errs.Conflict("远端配置已变更，请刷新后重试")
)

func emptyRemote() remoteConfig { return remoteConfig{Kind: "webdav"} }

func remoteSafePath(s string) bool {
	if strings.Contains(s, "//") || strings.ContainsAny(s, "\\%?#") || strings.IndexFunc(s, unicode.IsControl) >= 0 {
		return false
	}
	for _, part := range strings.Split(s, "/") {
		if part == "." || part == ".." {
			return false
		}
	}
	return true
}

func (s *remoteSettings) validate() error {
	u, err := url.Parse(strings.TrimSpace(s.Endpoint))
	if err != nil || len(s.Endpoint) > 2048 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		strings.ContainsAny(s.Endpoint, "?#") || strings.Contains(u.Host, "%") || strings.HasSuffix(u.Host, ":") ||
		!remoteSafePath(u.Path) {
		return errs.BadRequest("请填写 HTTPS 地址，不含凭据、查询参数或跳转路径")
	}
	if port := u.Port(); port != "" {
		n, e := strconv.ParseUint(port, 10, 16)
		if e != nil || n == 0 {
			return errs.BadRequest("端口无效")
		}
	}
	if ip, e := netip.ParseAddr(u.Hostname()); e == nil {
		if !remoteAddressAllowed(ip, s.Private) {
			return remoteDenied
		}
	} else if !remoteHost.MatchString(u.Hostname()) || strings.EqualFold(strings.TrimSuffix(u.Hostname(), "."), "localhost") {
		return remoteDenied
	}
	s.Username = strings.TrimSpace(s.Username)
	if s.Username == "" || len(s.Username) > 256 || strings.Contains(s.Username, ":") ||
		strings.TrimSpace(s.Secret) == "" || len(s.Secret) > 2048 || strings.IndexFunc(s.Username+s.Secret, unicode.IsControl) >= 0 {
		return errs.BadRequest("保存时请重新填写有效的账号和密钥")
	}
	switch s.Kind {
	case "webdav":
		if s.Bucket != "" || s.Region != "" || s.Prefix != "" {
			return errs.Invalid()
		}
		u.Path = strings.TrimSuffix(u.Path, "/") + "/"
	case "s3":
		if u.Path != "" && u.Path != "/" || !remoteBucket.MatchString(s.Bucket) || strings.Contains(s.Bucket, "..") ||
			!remoteRegion.MatchString(s.Region) || !remoteKey.MatchString(s.Username) ||
			!remotePrefix.MatchString(s.Prefix) || !remoteSafePath(s.Prefix) || strings.HasPrefix(s.Prefix, "/") {
			return errs.BadRequest("请检查 S3 根地址、桶名、区域、路径前缀和访问密钥 ID")
		}
		u.Path = ""
		s.Prefix = strings.TrimSuffix(s.Prefix, "/")
	default:
		return errs.Invalid()
	}
	u.RawPath = ""
	s.Endpoint = u.String()
	return nil
}

func remoteSealPrefix(c *httpx.C) string { return "sky-remote:config:v1:" + currentBook(c) + "\n" }

func loadRemote(c *httpx.C) (remoteSettings, error) {
	var s remoteSettings
	var revision, sealed string
	err := c.Q.QueryRow("select revision,sealed from remote_backup_config where id=1").Scan(&revision, &sealed)
	if errors.Is(err, sql.ErrNoRows) {
		return remoteSettings{remoteConfig: emptyRemote()}, nil
	}
	if err != nil {
		return s, err
	}
	plain, err := c.DB.Vault().Decrypt(sealed)
	raw, ok := strings.CutPrefix(plain, remoteSealPrefix(c))
	if err != nil || !crypto.IsEncrypted(sealed) || !ok || json.Unmarshal([]byte(raw), &s) != nil || s.Revision != revision || s.validate() != nil {
		return remoteSettings{}, errs.Conflict("无法解密远端配置，请核对服务器加密密钥")
	}
	return s, nil
}

func remoteResponse(c *httpx.C, cfg remoteConfig) any {
	return struct {
		remoteConfig
		Secure bool `json:"secure_transport"`
	}{cfg, auth.IsHTTPS(c.Context)}
}

func getRemote(c *httpx.C) (any, error) {
	s, err := loadRemote(c)
	return remoteResponse(c, s.remoteConfig), err
}

func saveRemote(c *httpx.C) (any, error) {
	if !auth.IsHTTPS(c.Context) {
		return nil, errs.Forbidden("保存远端凭据需通过 HTTPS 访问账本服务")
	}
	s, err := httpx.Bind[remoteSettings](c)
	if err != nil {
		return nil, err
	}
	if err = s.validate(); err != nil {
		return nil, err
	}
	old := s.Revision
	s.Revision = rand.Text()
	raw, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	sealed, err := c.DB.Vault().Encrypt(remoteSealPrefix(c) + string(raw))
	if err != nil || !crypto.IsEncrypted(sealed) {
		return nil, errs.Internal("无法加密远端配置")
	}
	var result sql.Result
	if old == "" {
		result, err = c.Q.Exec("insert into remote_backup_config(id,revision,sealed) values(1,?,?) on conflict(id) do nothing", s.Revision, sealed)
	} else {
		result, err = c.Q.Exec("update remote_backup_config set revision=?,sealed=?,preview_hash='',preview_until=0,source_digest='' where id=1 and revision=?", s.Revision, sealed, old)
	}
	return remoteResponse(c, s.remoteConfig), remoteAffected(result, err, remoteChanged)
}

func remoteAffected(result sql.Result, err, errorIfMissing error) error {
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return errorIfMissing
	}
	return err
}

type remoteVersion struct {
	Revision string `json:"revision"`
}

func disconnectRemote(c *httpx.C) (any, error) {
	v, err := httpx.Bind[remoteVersion](c)
	if err != nil {
		return nil, err
	}
	result, err := c.Q.Exec("delete from remote_backup_config where id=1 and revision=?", v.Revision)
	return remoteResponse(c, emptyRemote()), remoteAffected(result, err, remoteChanged)
}
