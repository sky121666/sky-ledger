package money

import (
	"math/big"

	"sky-ledger/internal/platform/errs"
)

func Ratio(n, d, scale int64) (int64, error) {
	if d == 0 {
		return 0, nil
	}
	v := new(big.Int).Mul(big.NewInt(n), big.NewInt(scale))
	v.Quo(v, big.NewInt(d))
	if !v.IsInt64() {
		return 0, errs.BadRequest("比例超出范围")
	}
	return v.Int64(), nil
}

func Add(a, b int64) (int64, error) {
	s := a + b
	if (b > 0 && s < a) || (b < 0 && s > a) {
		return 0, errs.BadRequest("金额超出范围")
	}
	return s, nil
}
