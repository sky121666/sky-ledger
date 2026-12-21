package ledger

import (
	"encoding/csv"
	"encoding/json"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func exportCSV(c *httpx.C) (any, error) {
	q, args, e := filter(c)
	if e != nil {
		return nil, e
	}
	rows, e := db.Select[Transaction](c.Q, Select+q+Order, args...)
	if e != nil {
		return nil, e
	}
	var s strings.Builder
	w := csv.NewWriter(&s)
	if e = w.Write(strings.Fields("occurred_on type amount_cents account_id to_account_id category_id remark tags external_source external_ref")); e != nil {
		return nil, e
	}
	optional := func(v *int64) string {
		if v == nil {
			return ""
		}
		return strconv.FormatInt(*v, 10)
	}
	for _, r := range rows {
		tags, e := json.Marshal(r.Tags)
		if e != nil {
			return nil, e
		}
		if e = w.Write([]string{r.OccurredOn, r.Type, optional(&r.AmountCents), optional(&r.AccountID), optional(r.ToAccountID), optional(r.CategoryID), r.Remark, string(tags), r.ExternalSource, r.ExternalRef}); e != nil {
			return nil, e
		}
	}
	w.Flush()
	if e = w.Error(); e != nil {
		return nil, e
	}
	c.Header("Content-Disposition", "attachment; filename=sky-ledger.csv")
	c.Data(200, "text/csv; charset=utf-8", []byte(s.String()))
	return nil, nil
}

func importLine(c *httpx.C, keys, line []string, account int64) error {
	if len(keys) != len(line) {
		return errs.Invalid()
	}
	b := Input{AccountID: account}
	for i, k := range keys {
		v := line[i]
		if v == "" {
			continue
		}
		switch k {
		case "type":
			b.Type = v
		case "remark":
			b.Remark = v
		case "occurred_on":
			b.OccurredOn = v
		case "tags":
			if json.Unmarshal([]byte(v), &b.Tags) != nil {
				return errs.Invalid()
			}
		case "external_source":
			b.ExternalSource = v
		case "external_ref":
			b.ExternalRef = v
		case "amount_cents", "account_id", "category_id", "to_account_id":
			n, e := httpx.Positive(v)
			if e != nil {
				return e
			}
			switch k {
			case "amount_cents":
				b.AmountCents = n
			case "account_id":
				b.AccountID = n
			case "category_id":
				b.CategoryID = &n
			default:
				b.ToAccountID = &n
			}
		}
	}
	_, _, e := CreateWithDedup(c, b, "")
	return e
}

func importCSV(c *httpx.C) (any, error) {
	b, e := httpx.Bind[csvRequest](c)
	if e != nil {
		return nil, e
	}
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(b.CSVContent, "\ufeff")))
	reader.FieldsPerRecord = -1
	rows, e := reader.ReadAll()
	if e != nil || len(rows) == 0 {
		return nil, errs.Invalid()
	}
	if source, headerIdx := detectBillSource(rows); source != "" {
		return importThirdPartyBill(c, source, rows, headerIdx, b)
	}
	keys := rows[0]
	failures := []string{}
	count := 0
	for idx := 1; idx < len(rows); idx++ {
		line := rows[idx]
		if _, e = c.Q.Exec("savepoint line"); e != nil {
			return nil, e
		}
		rowC := c
		if b.DryRun {
			tmp := *c
			tmp.DB = nil
			rowC = &tmp
		}
		if e = importLine(rowC, keys, line, b.DefaultAccountID); e != nil {
			if _, e = c.Q.Exec("rollback to line"); e != nil {
				return nil, e
			}
			failures = append(failures, "无效行 "+strconv.Itoa(idx+1))
		} else {
			count++
			if b.DryRun {
				if _, e = c.Q.Exec("rollback to line"); e != nil {
					return nil, e
				}
			}
		}
		if _, e = c.Q.Exec("release line"); e != nil {
			return nil, e
		}
	}
	if b.DryRun {
		return gin.H{
			"dry_run":           true,
			"ready_count":       count,
			"imported":          0,
			"skipped":           len(failures),
			"duplicated":        0,
			"source":            "sky",
			"account_breakdown": []AccountRouteStat{},
			"conflicts":         []BillConflict{},
			"preview_rows":      []BillPreviewRow{},
			"errors":            failures,
		}, nil
	}
	return gin.H{"errors": failures, "skipped": len(failures), "duplicated": 0, "source": "sky", "imported": count}, nil
}
