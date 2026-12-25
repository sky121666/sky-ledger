package netguard

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"sync"
	"time"
)

var (
	ErrBlocked   = errors.New("目标地址被拦截：禁止访问本机、内网或保留地址")
	ErrDNSFailed = errors.New("目标域名解析失败")
)

var (
	awsIPv6Metadata = netip.MustParseAddr("fd00:ec2::254")
	globalIPv6      = netip.MustParsePrefix("2000::/3")
	blockedPrefixes = []netip.Prefix{
		netip.MustParsePrefix("0.0.0.0/8"),
		netip.MustParsePrefix("100.64.0.0/10"),
		netip.MustParsePrefix("168.63.129.16/32"),
		netip.MustParsePrefix("192.0.0.0/24"),
		netip.MustParsePrefix("192.0.2.0/24"),
		netip.MustParsePrefix("192.88.99.0/24"),
		netip.MustParsePrefix("198.18.0.0/15"),
		netip.MustParsePrefix("198.51.100.0/24"),
		netip.MustParsePrefix("203.0.113.0/24"),
		netip.MustParsePrefix("240.0.0.0/4"),
		netip.MustParsePrefix("2001::/23"),
		netip.MustParsePrefix("2001:db8::/32"),
		netip.MustParsePrefix("2002::/16"),
		netip.MustParsePrefix("3fff::/20"),
	}
)

var (
	resolverMu   sync.RWMutex
	lookupIPAddr = func(ctx context.Context, host string) ([]net.IPAddr, error) {
		return net.DefaultResolver.LookupIPAddr(ctx, host)
	}
)

// SetLookupIPAddrForTest swaps the DNS resolver used by the SSRF guard during tests.
func SetLookupIPAddrForTest(fn func(context.Context, string) ([]net.IPAddr, error)) func() {
	resolverMu.Lock()
	prev := lookupIPAddr
	if fn != nil {
		lookupIPAddr = fn
	}
	resolverMu.Unlock()
	return func() {
		resolverMu.Lock()
		lookupIPAddr = prev
		resolverMu.Unlock()
	}
}

func resolveHostIPs(ctx context.Context, host string) ([]net.IPAddr, error) {
	resolverMu.RLock()
	fn := lookupIPAddr
	resolverMu.RUnlock()
	return fn(ctx, host)
}

// PublicAddressAllowed reports whether ip is a routable public unicast address,
// excluding loopback, private, link-local, metadata, CGNAT and special-use ranges.
func PublicAddressAllowed(ip netip.Addr) bool {
	return RemoteAddressAllowed(ip, false)
}

// RemoteAddressAllowed permits routable public unicast addresses and, when
// allowPrivate is true, RFC1918 / IPv6 unique-local ranges (never loopback,
// link-local, metadata or special-use ranges).
func RemoteAddressAllowed(ip netip.Addr, allowPrivate bool) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || !ip.IsGlobalUnicast() || ip.Zone() != "" || ip == awsIPv6Metadata {
		return false
	}
	if ip.IsPrivate() {
		return allowPrivate
	}
	if ip.Is6() && !globalIPv6.Contains(ip) {
		return false
	}
	for _, prefix := range blockedPrefixes {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

// BlockedIP reports whether ip must be rejected when private/local access is disabled.
func BlockedIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	return !PublicAddressAllowed(addr)
}

// ResolveDialAddr resolves host:port and verifies every returned IP when allowPrivate is false.
func ResolveDialAddr(ctx context.Context, host, port string, allowPrivate bool) (string, error) {
	if ip := net.ParseIP(host); ip != nil {
		if !allowPrivate && BlockedIP(ip) {
			return "", ErrBlocked
		}
		return net.JoinHostPort(ip.String(), port), nil
	}
	ips, err := resolveHostIPs(ctx, host)
	if err != nil {
		return "", ErrDNSFailed
	}
	if len(ips) == 0 {
		return "", ErrDNSFailed
	}
	for _, ip := range ips {
		if !allowPrivate && BlockedIP(ip.IP) {
			return "", ErrBlocked
		}
	}
	return net.JoinHostPort(ips[0].IP.String(), port), nil
}

type guardedRoundTripper struct {
	base http.RoundTripper
}

func (g guardedRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Hostname()
	if ip := net.ParseIP(host); ip != nil {
		if BlockedIP(ip) {
			return nil, ErrBlocked
		}
		return g.base.RoundTrip(req)
	}
	ips, err := resolveHostIPs(req.Context(), host)
	if err != nil || len(ips) == 0 {
		return nil, ErrDNSFailed
	}
	for _, ip := range ips {
		if BlockedIP(ip.IP) {
			return nil, ErrBlocked
		}
	}
	return g.base.RoundTrip(req)
}

var (
	transportMu     sync.Mutex
	cachedBase      *http.Transport
	cachedPublicTR  *http.Transport
	cachedPrivateTR *http.Transport
)

func sharedTransport(base *http.Transport, allowPrivate bool) *http.Transport {
	transportMu.Lock()
	defer transportMu.Unlock()
	if cachedBase != base {
		dialer := &net.Dialer{Timeout: 8 * time.Second}
		pub := base.Clone()
		pub.Proxy = nil
		pub.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			target, err := ResolveDialAddr(ctx, host, port, false)
			if err != nil {
				return nil, err
			}
			return dialer.DialContext(ctx, network, target)
		}
		priv := base.Clone()
		priv.Proxy = nil
		cachedBase = base
		cachedPublicTR = pub
		cachedPrivateTR = priv
	}
	if allowPrivate {
		return cachedPrivateTR
	}
	return cachedPublicTR
}

// HTTPClient returns an *http.Client with redirect disabled, timeout applied,
// SSRF protection (when allowPrivate is false), and reusable Transport pools.
func HTTPClient(allowPrivate bool, timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	base := http.DefaultTransport
	var rt http.RoundTripper = base
	if baseTR, ok := base.(*http.Transport); ok {
		rt = sharedTransport(baseTR, allowPrivate)
	} else if !allowPrivate {
		rt = guardedRoundTripper{base: base}
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: rt,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}
