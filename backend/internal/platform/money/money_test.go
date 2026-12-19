package money

import (
	"math"
	"testing"
)

func TestCheckedMoney(t *testing.T) {
	if _, e := Add(math.MaxInt64, 1); e == nil {
		t.Fatal("overflow")
	}
	if _, e := Add(math.MinInt64, -1); e == nil {
		t.Fatal("underflow")
	}
	if _, e := Ratio(math.MaxInt64, 1, 100); e == nil {
		t.Fatal("ratio overflow")
	}
	if n, e := Ratio(math.MaxInt64, math.MaxInt64, 10000); e != nil || n != 10000 {
		t.Fatal(n, e)
	}
}
