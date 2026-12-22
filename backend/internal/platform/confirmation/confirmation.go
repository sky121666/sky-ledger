// Package confirmation scopes preview digests to one operation in one book.
package confirmation

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"hash"
)

type Digest struct{ h hash.Hash }

// New takes the resolved book ID, never a client-supplied request field.
// An omitted ID and the explicit main book select the same store.
func New(bookID, operation string) Digest {
	h := sha256.New()
	// A fixed pair of strings always encodes, and a hash accepts every write.
	_ = json.NewEncoder(h).Encode([2]string{cmp.Or(bookID, "main"), operation})
	return Digest{h}
}

func (d Digest) Write(p []byte) (int, error) { return d.h.Write(p) }
func (d Digest) Token() string               { return hex.EncodeToString(d.h.Sum(nil)) }
