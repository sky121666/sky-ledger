package ops

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"sky-ledger/internal/platform/errs"
)

var (
	remoteDenied      = errs.BadRequest("远端地址不允许访问。内网存储需明确授权，回环和链路本地地址不可用")
	remoteUnavailable = &errs.AppError{Status: 502, Code: "502", Message: "远端连接失败，请检查地址、证书、权限和服务状态"}
	remoteTooLarge    = &errs.AppError{Status: 413, Code: "413", Message: "远端备份超过 128 MiB 限制"}
)

// Never grant access to metadata, loopback, translation or special-use ranges.
// Explicit consent additionally permits RFC1918 and IPv6 unique-local addresses.
func remoteAddressAllowed(ip netip.Addr, private bool) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.Zone() != "" || ip == netip.MustParseAddr("fd00:ec2::254") {
		return false
	}
	if ip.IsPrivate() {
		return private
	}
	if ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip) {
		return false
	}
	for _, s := range []string{"0.0.0.0/8", "100.64.0.0/10", "168.63.129.16/32", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"} {
		if netip.MustParsePrefix(s).Contains(ip) {
			return false
		}
	}
	return true
}

type remoteNetwork struct {
	lookup func(context.Context, string, string) ([]netip.Addr, error)
	dial   func(context.Context, string, string) (net.Conn, error)
	roots  *x509.CertPool
}

type remoteStore struct {
	remoteSettings
	base   url.URL
	client *http.Client
	ctx    context.Context
}

func (n remoteNetwork) connect(ctx context.Context, s remoteSettings) (*remoteStore, error) {
	u, err := url.Parse(s.Endpoint)
	if err != nil {
		return nil, remoteDenied
	}
	lookupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ips, err := n.lookup(lookupCtx, "ip", u.Hostname())
	if err != nil || len(ips) == 0 {
		return nil, remoteUnavailable
	}
	for _, ip := range ips {
		if !remoteAddressAllowed(ip, s.Private) {
			return nil, remoteDenied
		}
	}
	port := u.Port()
	if port == "" {
		port = "443"
	}
	// Resolve exactly once per operation, including paginated requests. Dial
	// only numeric addresses from this checked set; verify TLS for the URL host.
	transport := &http.Transport{
		TLSClientConfig:    &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: n.roots, ServerName: u.Hostname()},
		DisableCompression: true, MaxResponseHeaderBytes: 64 << 10,
		TLSHandshakeTimeout: 6 * time.Second, ResponseHeaderTimeout: 15 * time.Second,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			for _, ip := range ips {
				conn, e := n.dial(ctx, "tcp", net.JoinHostPort(ip.Unmap().String(), port))
				if e == nil {
					return conn, nil
				}
				if ctx.Err() != nil {
					break
				}
			}
			return nil, remoteUnavailable
		},
	}
	client := &http.Client{Transport: transport, Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if s.Kind == "s3" {
		u.Path = "/" + s.Bucket
	}
	return &remoteStore{s, *u, client, ctx}, nil
}

func (s *remoteStore) key(name string) string {
	if s.Prefix != "" {
		return s.Prefix + "/" + name
	}
	return name
}

func (s *remoteStore) call(method, name string, query url.Values, body []byte, limit int64) ([]byte, error) {
	u := s.base
	if name != "" {
		if s.Kind == "s3" {
			u.Path += "/"
		}
		u.Path += s.key(name)
	}
	u.RawQuery = strings.ReplaceAll(query.Encode(), "+", "%20")
	req, err := http.NewRequestWithContext(s.ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return nil, remoteUnavailable
	}
	if method == "PUT" {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	if s.Kind == "s3" {
		signRemoteS3(req, body, s.remoteSettings, time.Now().UTC())
	} else {
		req.SetBasicAuth(s.Username, s.Secret)
		if method == "PROPFIND" {
			req.Header.Set("Depth", "1")
			req.Header.Set("Content-Type", "application/xml; charset=utf-8")
		}
	}
	res, err := s.client.Do(req)
	if err != nil {
		var timeout net.Error
		if errors.As(err, &timeout) && timeout.Timeout() {
			return nil, &errs.AppError{Status: 504, Code: "504", Message: "远端请求超时，请稍后重试"}
		}
		return nil, remoteUnavailable
	}
	defer res.Body.Close()
	code := res.StatusCode
	switch {
	case code >= 300 && code < 400:
		return nil, errs.BadRequest("不允许重定向，请填写远端最终地址")
	case code == 401 || code == 403:
		return nil, errs.BadRequest("远端拒绝访问，请核对凭据、区域及目录权限")
	case code == 404:
		return nil, errs.NotFound("远端目录、存储桶或文件不存在")
	case method == "PUT" && (code == 200 || code == 201 || code == 204):
		return nil, nil
	case method == "GET" && code == 200, method == "PROPFIND" && code == 207:
		if res.Header.Get("Content-Encoding") != "" && res.Header.Get("Content-Encoding") != "identity" {
			return nil, remoteUnavailable
		}
		return remoteRead(res.Body, res.ContentLength, limit)
	default:
		return nil, remoteUnavailable
	}
}

func remoteRead(r io.Reader, length, limit int64) ([]byte, error) {
	tooLarge := errs.BadRequest("远端目录过大，请改用专用目录或路径前缀")
	if limit == archiveLimit {
		tooLarge = remoteTooLarge
	}
	if length > limit {
		return nil, tooLarge
	}
	raw, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, remoteUnavailable
	}
	if int64(len(raw)) > limit {
		return nil, tooLarge
	}
	return raw, nil
}
