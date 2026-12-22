package budgets

import (
	"database/sql"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const planRoot = "/budgets/plans"
const maxPlanCents = 9007199254740991

func registerPlans(a httpx.API) {
	a.Route("GET", planRoot+"/rollover", previewRollover)
	a.Route("POST", planRoot+"/rollover", applyRollover)
	a.Route("GET", planRoot+"/goals", listGoals)
	a.Writes(planRoot+"/goals", saveGoal)
	a.Route("POST", planRoot+"/goals/:id/entries", addSavings)
	a.Route("POST", planRoot+"/goals/:id/revoke", revokeSavings)
	a.Route("GET", planRoot+"/subscriptions", listSubscriptions)
	a.Writes(planRoot+"/subscriptions", saveSubscription)
	a.Route("GET", planRoot+"/candidates", candidates)
}

var planKey = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)

func validText(s string, limit int) bool {
	return strings.TrimSpace(s) == s && strings.IndexFunc(s, unicode.IsControl) < 0 && utf8.RuneCountInString(s) <= limit
}

func validDay(s string) bool {
	t, e := httpx.Date(s, time.DateOnly)
	return e == nil && t.Year() > 0
}

func checkChanged(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return errs.Conflict("数据已变更，请刷新后重试")
	}
	return nil
}
