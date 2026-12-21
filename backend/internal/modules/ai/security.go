package ai

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"time"
)

var aiCGNATPrefix = netip.MustParsePrefix("100.64.0.0/10")

var lookupIPAddr = func(ctx context.Context, host string) ([]net.IPAddr, error) {
	return net.DefaultResolver.LookupIPAddr(ctx, host)
}

// SetLookupIPAddrForTest swaps the DNS resolver used by the SSRF guard during tests.
func SetLookupIPAddrForTest(fn func(context.Context, string) ([]net.IPAddr, error)) func() {
	prev := lookupIPAddr
	if fn != nil {
		lookupIPAddr = fn
	}
	return func() { lookupIPAddr = prev }
}

func aiBlockedIP(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return true
	}
	if addr, ok := netip.AddrFromSlice(ip); ok && aiCGNATPrefix.Contains(addr.Unmap()) {
		return true
	}
	return false
}

func aiResolveDialAddr(ctx context.Context, host, port string) (string, error) {
	if ip := net.ParseIP(host); ip != nil {
		if aiBlockedIP(ip) {
			return "", errors.New("AI 服务商地址被拦截")
		}
		return net.JoinHostPort(ip.String(), port), nil
	}
	ips, err := lookupIPAddr(ctx, host)
	if err != nil {
		return "", err
	}
	if len(ips) == 0 {
		return "", errors.New("AI 服务商域名解析失败")
	}
	for _, ip := range ips {
		if aiBlockedIP(ip.IP) {
			return "", errors.New("AI 服务商地址被拦截")
		}
	}
	return net.JoinHostPort(ips[0].IP.String(), port), nil
}

type aiPrivateIPGuard struct {
	base http.RoundTripper
}

func (g aiPrivateIPGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Hostname()
	if ip := net.ParseIP(host); ip != nil && aiBlockedIP(ip) {
		return nil, errors.New("AI 服务商地址被拦截")
	}
	ips, err := lookupIPAddr(req.Context(), host)
	if err != nil {
		return nil, err
	}
	if len(ips) == 0 {
		return nil, errors.New("AI 服务商域名解析失败")
	}
	for _, ip := range ips {
		if aiBlockedIP(ip.IP) {
			return nil, errors.New("AI 服务商地址被拦截")
		}
	}
	return g.base.RoundTrip(req)
}

func aiHTTPClient(allowPrivate bool) *http.Client {
	return aiHTTPClientWithTimeout(allowPrivate, 12*time.Second)
}

func aiHTTPClientWithTimeout(allowPrivate bool, timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	base := http.DefaultTransport
	transport := base
	if baseTransport, ok := base.(*http.Transport); ok {
		tr := baseTransport.Clone()
		tr.Proxy = nil
		if !allowPrivate {
			dialer := &net.Dialer{Timeout: 8 * time.Second}
			tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
				host, port, err := net.SplitHostPort(addr)
				if err != nil {
					return nil, err
				}
				target, err := aiResolveDialAddr(ctx, host, port)
				if err != nil {
					return nil, err
				}
				return dialer.DialContext(ctx, network, target)
			}
		}
		transport = tr
	} else if !allowPrivate {
		transport = aiPrivateIPGuard{base: base}
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}
