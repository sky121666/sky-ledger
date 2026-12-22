package ledger

import "sky-ledger/internal/platform/httpx"

var featureRoutes []func(httpx.API)

// Ledger features register during package initialization, once per process.
func addFeatureRoutes(fn func(httpx.API)) {
	featureRoutes = append(featureRoutes, fn)
}
