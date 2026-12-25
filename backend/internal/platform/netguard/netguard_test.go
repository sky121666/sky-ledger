package netguard

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestBlockedIPAndRemoteAddressAllowed(t *testing.T) {
	for _, raw := range []string{"93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"} {
		ip := net.ParseIP(raw)
		if BlockedIP(ip) {
			t.Errorf("public IP %s should not be blocked", raw)
		}
		addr := netip.MustParseAddr(raw)
		if !RemoteAddressAllowed(addr, false) || !RemoteAddressAllowed(addr, true) {
			t.Errorf("public IP %s should be allowed for remote", raw)
		}
	}
	for _, raw := range []string{
		"127.0.0.1", "::1", "0.0.0.0", "10.0.0.1", "172.16.0.1", "192.168.1.1",
		"169.254.169.254", "168.63.129.16", "100.64.0.1", "192.0.2.1", "198.18.0.1",
		"224.0.0.1", "240.0.0.1", "::ffff:127.0.0.1", "::ffff:168.63.129.16",
		"fd00:ec2::254", "fc00::1", "fe80::1", "2001:db8::1",
	} {
		ip := net.ParseIP(raw)
		if !BlockedIP(ip) {
			t.Errorf("non-public IP %s should be blocked", raw)
		}
	}
	if !RemoteAddressAllowed(netip.MustParseAddr("192.168.1.10"), true) {
		t.Fatal("expected RFC1918 allowed when allowPrivate=true")
	}
	if !RemoteAddressAllowed(netip.MustParseAddr("fd12:3456::1"), true) {
		t.Fatal("expected IPv6 ULA allowed when allowPrivate=true")
	}
	for _, alwaysDenied := range []string{"127.0.0.1", "169.254.169.254", "168.63.129.16", "fd00:ec2::254", "240.0.0.1"} {
		if RemoteAddressAllowed(netip.MustParseAddr(alwaysDenied), true) {
			t.Errorf("expected %s denied even when allowPrivate=true", alwaysDenied)
		}
	}
}

func TestDNSFailureFailClosed(t *testing.T) {
	restore := SetLookupIPAddrForTest(func(context.Context, string) ([]net.IPAddr, error) {
		return nil, errors.New("nxdomain")
	})
	defer restore()

	if _, err := ResolveDialAddr(context.Background(), "missing.invalid", "443", false); !errors.Is(err, ErrDNSFailed) {
		t.Fatalf("ResolveDialAddr err=%v, want ErrDNSFailed", err)
	}

	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Fatal("base transport must not be called when DNS fails")
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("ok"))}, nil
	})
	req, _ := http.NewRequest("GET", "https://missing.invalid/hook", nil)
	if _, err := HTTPClient(false, time.Second).Do(req); err == nil || !errors.Is(err, ErrDNSFailed) {
		t.Fatalf("HTTPClient err=%v, want ErrDNSFailed", err)
	}
}

func TestHTTPClientReusesTransportPool(t *testing.T) {
	c1 := HTTPClient(false, 5*time.Second)
	c2 := HTTPClient(false, 10*time.Second)
	if c1.Transport != c2.Transport {
		t.Fatal("expected public clients to reuse the same http.Transport singleton")
	}
	p1 := HTTPClient(true, 5*time.Second)
	p2 := HTTPClient(true, 10*time.Second)
	if p1.Transport != p2.Transport {
		t.Fatal("expected private clients to reuse the same http.Transport singleton")
	}
	if c1.Transport == p1.Transport {
		t.Fatal("public and private transports must remain distinct")
	}
}
