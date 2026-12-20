package notifications

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"time"
)

var cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")

func isBlockedIP(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return true
	}
	if addr, ok := netip.AddrFromSlice(ip); ok {
		addr = addr.Unmap()
		if cgnatPrefix.Contains(addr) {
			return true
		}
	}
	return false
}

func resolveDialAddr(ctx context.Context, host, port string, allowPrivate bool) (string, error) {
	if ip := net.ParseIP(host); ip != nil {
		if !allowPrivate && isBlockedIP(ip) {
			return "", errors.New("已拦截内网或本机地址")
		}
		return net.JoinHostPort(ip.String(), port), nil
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return "", err
	}
	if len(ips) == 0 {
		return "", errors.New("域名解析失败")
	}
	for _, ipAddr := range ips {
		if !allowPrivate && isBlockedIP(ipAddr.IP) {
			return "", errors.New("已拦截内网或本机地址")
		}
	}
	return net.JoinHostPort(ips[0].IP.String(), port), nil
}

type privateIPGuard struct {
	base http.RoundTripper
}

func (g privateIPGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Hostname()
	if ip := net.ParseIP(host); ip != nil && isBlockedIP(ip) {
		return nil, errors.New("已拦截内网或本机地址")
	}
	if ips, err := net.DefaultResolver.LookupIPAddr(req.Context(), host); err == nil {
		for _, ipAddr := range ips {
			if isBlockedIP(ipAddr.IP) {
				return nil, errors.New("已拦截内网或本机地址")
			}
		}
	}
	return g.base.RoundTrip(req)
}

func safeHTTPClient(blockPrivate bool) *http.Client {
	if !blockPrivate {
		return httpClient()
	}
	base := http.DefaultTransport
	var rt http.RoundTripper
	if baseTransport, ok := base.(*http.Transport); ok {
		tr := baseTransport.Clone()
		tr.Proxy = nil
		dialer := &net.Dialer{Timeout: 8 * time.Second}
		tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			target, err := resolveDialAddr(ctx, host, port, false)
			if err != nil {
				return nil, err
			}
			return dialer.DialContext(ctx, network, target)
		}
		rt = tr
	} else {
		rt = privateIPGuard{base: base}
	}
	return &http.Client{
		Timeout:       10 * time.Second,
		Transport:     rt,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}
