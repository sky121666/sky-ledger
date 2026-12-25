package sharing

import (
	"math"
	"testing"
)

func TestSharingAllocationConservesCents(t *testing.T) {
	for count := int64(2); count <= 100; count++ {
		for _, basis := range []int64{count, 2*count - 1, 100, 101, math.MaxInt64} {
			parts := make([]sharePart, count-1)
			for i := range parts {
				parts[i].Name = string(rune('一' + i))
			}
			total, err := allocateShares("equal", basis, parts, false)
			if err != nil {
				t.Fatal(err)
			}
			self := basis - total
			if self != basis/count+min(int64(1), basis%count) {
				t.Fatalf("self %d/%d got %d", basis, count, self)
			}
			left := total
			for i, part := range parts {
				if part.Amount > self || part.Amount < self-1 || part.Amount <= 0 || left < part.Amount || (i > 0 && part.Amount > parts[i-1].Amount) {
					t.Fatalf("invalid allocation %d/%d: %+v", basis, count, parts)
				}
				left -= part.Amount
			}
			if left != 0 {
				t.Fatal(left)
			}
		}
	}
}
