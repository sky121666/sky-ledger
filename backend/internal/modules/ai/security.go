package ai

import (
	"context"
	"net"
	"net/http"
	"time"

	"sky-ledger/internal/platform/netguard"
)

// SetLookupIPAddrForTest swaps the DNS resolver used by the SSRF guard during tests.
func SetLookupIPAddrForTest(fn func(context.Context, string) ([]net.IPAddr, error)) func() {
	return netguard.SetLookupIPAddrForTest(fn)
}

func aiHTTPClient(allowPrivate bool) *http.Client {
	return aiHTTPClientWithTimeout(allowPrivate, 12*time.Second)
}

func aiHTTPClientWithTimeout(allowPrivate bool, timeout time.Duration) *http.Client {
	return netguard.HTTPClient(allowPrivate, timeout)
}
