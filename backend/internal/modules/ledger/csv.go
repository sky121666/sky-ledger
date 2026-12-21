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

type parsedCSVRow struct {
	lineNo       int
	input        Input
	txID         string
	refundOfTxID string
}

func parseCSVBool(raw string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "0", "false", "no":
		return false, nil
	case "1", "true", "yes":
		return true, nil
	default:
		return false, errs.Invalid()
	}
}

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
	if e = w.Write(strings.Fields("occurred_on type amount_cents account_id to_account_id category_id remark tags external_source external_ref exclude_from_stats tx_id refund_of_tx_id")); e != nil {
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
		if e = w.Write([]string{r.OccurredOn, r.Type, optional(&r.AmountCents), optional(&r.AccountID), optional(r.ToAccountID), optional(r.CategoryID), r.Remark, string(tags), r.ExternalSource, r.ExternalRef, strconv.FormatBool(r.ExcludeFromStats), strconv.FormatInt(r.ID, 10), optional(r.RefundOfID)}); e != nil {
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

func parseCSVRow(lineNo int, keys, line []string, account int64) (parsedCSVRow, error) {
	if len(keys) != len(line) {
		return parsedCSVRow{}, errs.Invalid()
	}
	row := parsedCSVRow{lineNo: lineNo, input: Input{AccountID: account}}
	for i, k := range keys {
		v := line[i]
		if v == "" {
			continue
		}
		switch k {
		case "type":
			row.input.Type = v
		case "remark":
			row.input.Remark = v
		case "occurred_on":
			row.input.OccurredOn = v
		case "tags":
			if json.Unmarshal([]byte(v), &row.input.Tags) != nil {
				return parsedCSVRow{}, errs.Invalid()
			}
		case "external_source":
			row.input.ExternalSource = v
		case "external_ref":
			row.input.ExternalRef = v
		case "exclude_from_stats":
			flag, err := parseCSVBool(v)
			if err != nil {
				return parsedCSVRow{}, err
			}
			row.input.ExcludeFromStats = flag
		case "tx_id":
			row.txID = strings.TrimSpace(v)
		case "refund_of_tx_id":
			row.refundOfTxID = strings.TrimSpace(v)
		case "amount_cents", "account_id", "category_id", "to_account_id":
			n, e := httpx.Positive(v)
			if e != nil {
				return parsedCSVRow{}, e
			}
			switch k {
			case "amount_cents":
				row.input.AmountCents = n
			case "account_id":
				row.input.AccountID = n
			case "category_id":
				row.input.CategoryID = &n
			default:
				row.input.ToAccountID = &n
			}
		}
	}
	return row, nil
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
	var phase1, phase2 []parsedCSVRow
	failures := []string{}
	seenTxID := map[string]int{}
	for idx := 1; idx < len(rows); idx++ {
		parsed, err := parseCSVRow(idx+1, keys, rows[idx], b.DefaultAccountID)
		if err != nil {
			failures = append(failures, "无效行 "+strconv.Itoa(idx+1))
			continue
		}
		if parsed.txID != "" {
			if _, dup := seenTxID[parsed.txID]; dup {
				failures = append(failures, "无效行 "+strconv.Itoa(idx+1))
				continue
			}
			seenTxID[parsed.txID] = parsed.lineNo
		}
		if parsed.refundOfTxID != "" {
			phase2 = append(phase2, parsed)
		} else {
			phase1 = append(phase1, parsed)
		}
	}
	if b.DryRun {
		if _, e = c.Q.Exec("savepoint csv_dry_run"); e != nil {
			return nil, e
		}
	}
	rowC := c
	if b.DryRun {
		tmp := *c
		tmp.DB = nil
		rowC = &tmp
	}
	idMap := map[string]int64{}
	count := 0
	execRow := func(row parsedCSVRow, isRefundPhase bool) error {
		if _, e = c.Q.Exec("savepoint line"); e != nil {
			return e
		}
		in := row.input
		var err error
		if isRefundPhase {
			origID, ok := idMap[row.refundOfTxID]
			if !ok {
				err = errs.Invalid()
			} else {
				in.RefundOfID = &origID
			}
		}
		var created Transaction
		if err == nil {
			created, _, err = CreateWithDedup(rowC, in, "")
		}
		if err != nil {
			if _, e = c.Q.Exec("rollback to line"); e != nil {
				return e
			}
			failures = append(failures, "无效行 "+strconv.Itoa(row.lineNo))
		} else {
			if !isRefundPhase && row.txID != "" {
				idMap[row.txID] = created.ID
			}
			count++
		}
		_, e = c.Q.Exec("release line")
		return e
	}
	for _, row := range phase1 {
		if e = execRow(row, false); e != nil {
			return nil, e
		}
	}
	for _, row := range phase2 {
		if e = execRow(row, true); e != nil {
			return nil, e
		}
	}
	if b.DryRun {
		if _, e = c.Q.Exec("rollback to csv_dry_run"); e != nil {
			return nil, e
		}
		if _, e = c.Q.Exec("release csv_dry_run"); e != nil {
			return nil, e
		}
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
