package ops

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"strconv"
	"strings"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type skyMatch struct {
	kind, day      string
	account, cents int64
}

func skyKey(row ledger.ImportBatchLine) skyMatch {
	return skyMatch{row.Type, strings.TrimSpace(row.OccurredOn), row.AccountID, row.AmountCents}
}

type skyValues struct {
	day       string
	cents     int64
	ambiguous bool
}

type skyReference struct {
	id int64
	skyMatch
}

type skyReversals map[skyReference]bool

// Purging deleted history leaves paired postings. Scan the archive's logs
// once across all batches, only if a missing transaction still needs proof.
func (pending skyReversals) verify(q db.Query) error {
	if len(pending) == 0 {
		return nil
	}
	rows, err := q.Query(`select transaction_id,account_id,type,occurred_on,delta_cents
		from account_logs where transaction_id is not null order by transaction_id,account_id,id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var prev, current skyReference
	for rows.Next() {
		if err = rows.Scan(&current.id, &current.account, &current.kind, &current.day, &current.cents); err != nil {
			return err
		}
		if current.kind == "reversal" && current.id == prev.id && current.account == prev.account && current.day == prev.day &&
			prev.cents != 0 && prev.cents != math.MinInt64 && current.cents == -prev.cents {
			if prev.cents < 0 {
				prev.cents = -prev.cents
			}
			for _, key := range skyOmissions(prev.skyMatch) {
				delete(pending, skyReference{prev.id, key})
			}
		}
		prev = current
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if len(pending) > 0 {
		return errs.Invalid()
	}
	return nil
}

func skyOmissions(m skyMatch) [6]skyMatch {
	return [6]skyMatch{
		{kind: m.kind, account: m.account, day: m.day},
		{kind: m.kind, account: m.account, cents: m.cents},
		{kind: m.kind, account: m.account},
		{kind: m.kind, day: m.day},
		{kind: m.kind, cents: m.cents},
		{kind: m.kind},
	}
}

// An in-file duplicate had neither a transaction ID nor an order key. Index
// the possible omissions once, so many such rows don't require a quadratic scan.
func matchSkyImports(rows []ledger.ImportBatchLine, wanted map[skyMatch]skyValues) {
	for _, row := range rows {
		if row.Status != "imported" {
			continue
		}
		for _, key := range skyOmissions(skyKey(row)) {
			prev, ok := wanted[key]
			if !ok {
				continue
			}
			if prev.cents == 0 {
				prev.day, prev.cents = row.OccurredOn, row.AmountCents
			} else if prev.day != row.OccurredOn || prev.cents != row.AmountCents {
				prev.ambiguous = true
			}
			wanted[key] = prev
		}
	}
}

func restoreSkyDetails(q db.Query, details string, rows []ledger.ImportBatchLine, pending skyReversals) (string, error) {
	var gaps []int
	wanted := map[skyMatch]skyValues{}
	for i, row := range rows {
		if row.Status != "existing" || row.AmountCents != 0 && strings.TrimSpace(row.OccurredOn) != "" {
			continue
		}
		gaps = append(gaps, i)
		if row.TransactionID == 0 {
			wanted[skyKey(row)] = skyValues{}
		}
	}
	if len(gaps) == 0 {
		return details, nil
	}
	if len(wanted) > 0 {
		matchSkyImports(rows, wanted)
	}
	var raw []json.RawMessage
	if json.Unmarshal([]byte(details), &raw) != nil {
		return "", errs.Invalid()
	}
	changed := false
	for _, i := range gaps {
		row := rows[i]
		var fields httpx.Patch
		if json.Unmarshal(raw[i], &fields) != nil || row.RowKey != "row:"+strconv.Itoa(row.LineNo) || row.OriginalBatchID != 0 {
			return "", errs.Invalid()
		}
		// The old exporter always emitted these fields, never null. Unmarshal
		// into a scalar alone cannot distinguish null from a zero value.
		for _, k := range []string{"occurred_on", "amount_cents", "account_id"} {
			if len(fields[k]) == 0 || string(fields[k]) == "null" {
				return "", errs.Invalid()
			}
		}
		var values skyValues
		if row.TransactionID != 0 {
			// An edited row cannot establish the date or amount seen by the original import.
			err := q.QueryRow(`select occurred_on,amount_cents,updated_at<>created_at
				from transactions where id=?`, row.TransactionID).Scan(&values.day, &values.cents, &values.ambiguous)
			if errors.Is(err, sql.ErrNoRows) {
				// A validated deletion proves the ID existed, but its final
				// snapshot need not be the version seen by this import.
				var deleted bool
				if err = q.QueryRow(`select exists(select 1 from transaction_history
					where transaction_id=? and action in ('delete','merge','undo'))`, row.TransactionID).Scan(&deleted); err != nil {
					return "", err
				}
				if !deleted {
					pending[skyReference{row.TransactionID, skyKey(row)}] = true
				}
				continue
			}
			if err != nil {
				return "", err
			}
			if row.AmountCents > 0 && row.AmountCents != values.cents ||
				strings.TrimSpace(row.OccurredOn) != "" && row.OccurredOn != values.day {
				values.ambiguous = true
			}
		} else {
			values = wanted[skyKey(row)]
			if fields["transaction_id"] != nil || values.cents == 0 {
				return "", errs.Invalid()
			}
		}
		if values.ambiguous {
			// Skipped rows permit neither undo nor restore. Preserve their gaps
			// when the original values cannot be established.
			continue
		}
		if strings.TrimSpace(row.OccurredOn) == "" {
			if err := fields.Set("occurred_on", values.day); err != nil {
				return "", err
			}
		}
		if row.AmountCents == 0 {
			if err := fields.Set("amount_cents", values.cents); err != nil {
				return "", err
			}
		}
		line, err := json.Marshal(fields)
		if err != nil {
			return "", err
		}
		raw[i], changed = line, true
	}
	if !changed {
		return details, nil
	}
	encoded, err := json.Marshal(raw)
	return string(encoded), err
}
