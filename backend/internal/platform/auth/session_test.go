package auth

import (
	"sync"
	"testing"
	"time"
)

func TestSessionTokensAreUniqueAtIdenticalExpiry(t *testing.T) {
	const key Key = "test-key"
	sameExpiry := time.Unix(2000000000, 0)
	var tokens [64]string
	var wg sync.WaitGroup
	for i := range tokens {
		wg.Go(func() {
			token, err := key.sign(0, sameExpiry)
			if err != nil {
				t.Error("could not sign test session")
				return
			}
			tokens[i] = token
		})
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, tok := range tokens {
		if tok == "" || seen[tok] {
			t.Fatal("same-second tokens must differ")
		}
		seen[tok] = true
	}
}
