package money

import (
	"math/big"
)

func Ratio(n, d, scale int64) int64 {
	if d == 0 {
		return 0
	}
	v := new(big.Int).Mul(big.NewInt(n), big.NewInt(scale))
	v.Quo(v, big.NewInt(d))
	if !v.IsInt64() {
		panic("ratio overflow")
	}
	return v.Int64()
}
func Add(a, b int64) int64 {
	s := a + b
	if (b > 0 && s < a) || (b < 0 && s > a) {
		panic("balance overflow")
	}
	return s
}
