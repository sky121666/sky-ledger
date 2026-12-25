package notifications

import (
	"context"
	"net/http"
	"time"

	"sky-ledger/internal/platform/netguard"
)

func resolveDialAddr(ctx context.Context, host, port string, allowPrivate bool) (string, error) {
	return netguard.ResolveDialAddr(ctx, host, port, allowPrivate)
}

func safeHTTPClient(blockPrivate bool) *http.Client {
	return netguard.HTTPClient(!blockPrivate, 10*time.Second)
}
