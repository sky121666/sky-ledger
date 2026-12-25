package importer

import (
	"encoding/csv"
	"encoding/json"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type parsedCSVRow struct {
	lineNo       int
	input        Input
	txID         string
	origin       string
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

func (h handler) exportCSV(c *httpx.C) (any, error) {
	q, args, e := h.d.Filter(c)
	if e != nil {
		return nil, e
	}
	rows, e := db.Select[Transaction](c.Q, h.d.Select+q+h.d.Order, args...)
	if e != nil {
		return nil, e
	}
	revision, e := db.ImportRevision(c.Q)
	if e != nil {
		return nil, e
	}
	var s strings.Builder
	w := csv.NewWriter(&s)
	if e = w.Write(strings.Fields("occurred_on type amount_cents account_id to_account_id category_id remark tags external_source external_ref exclude_from_stats tx_id refund_of_tx_id sky_origin")); e != nil {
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
		if e = w.Write([]string{r.OccurredOn, r.Type, optional(&r.AmountCents), optional(&r.AccountID), optional(r.ToAccountID), optional(r.CategoryID), r.Remark, string(tags), r.ExternalSource, r.ExternalRef, strconv.FormatBool(r.ExcludeFromStats), strconv.FormatInt(r.ID, 10), optional(r.RefundOfID), skyOrigin(c.BookID, revision, r)}); e != nil {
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
		case "sky_origin":
			row.origin = strings.TrimSpace(v)
		case "tx_id":
			row.txID = strings.TrimSpace(v)
		case "refund_of_tx_id":
			row.refundOfTxID = strings.TrimSpace(v)
		case "amount_cents", "account_id", "category_id", "to_account_id":
			// A zero amount can identify an existing order just like an empty
			// cell. New transactions still require a positive amount at write.
			if k == "amount_cents" && v == "0" {
				row.input.AmountCents = 0
				continue
			}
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

func (h handler) importCSV(c *httpx.C) (any, error) {
	b, e := httpx.Bind[importRequest](c)
	if e != nil {
		return nil, e
	}
	if b.DefaultAccountID < 0 {
		return nil, errs.Invalid()
	}
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(b.CSVContent, "\ufeff")))
	reader.FieldsPerRecord = -1
	rows, e := reader.ReadAll()
	if e != nil || len(rows) == 0 {
		return nil, errs.Invalid()
	}
	source, header := detectBillSource(rows)
	if source == "" {
		source = "sky"
	}
	if err := lockImport(c.Q, b.DryRun); err != nil {
		return nil, err
	}
	p, err := newImportPlan(c.Q, b, source, h.d)
	if err != nil {
		return nil, err
	}
	if source == "sky" {
		return p.routeSky(c, rows)
	}
	p.lines = readBillRows(rows, header, p.cats)
	return p.routeBills(c)
}

func (p *importPlan) routeSky(c *httpx.C, rows [][]string) (any, error) {
	var primary, refunds []parsedCSVRow
	txColumn := -1
	identityColumns := map[string]bool{}
	for i, name := range rows[0] {
		switch name {
		case "tx_id", "refund_of_tx_id", "sky_origin":
			if identityColumns[name] {
				return nil, errs.BadRequest("CSV 表头中的 " + name + " 重复")
			}
			identityColumns[name] = true
			if name == "tx_id" {
				txColumn = i
			}
		}
	}
	// A malformed row can still make a refund's parent ID ambiguous. Count
	// the raw column even if an earlier field in that row fails to parse.
	seen := map[string]int{}
	for i := 1; i < len(rows); i++ {
		if txColumn >= 0 && txColumn < len(rows[i]) {
			seen[strings.TrimSpace(rows[i][txColumn])]++
		}
		row, err := parseCSVRow(i+1, rows[0], rows[i], p.req.DefaultAccountID)
		in := row.input
		if !httpx.In(in.Type, "expense income transfer") {
			in.Type = ""
			err = errs.Invalid()
		}
		r := ImportBatchLine{BillPreviewRow: BillPreviewRow{
			LineNo: i + 1, RowKey: "row:" + strconv.Itoa(i+1), AccountMatch: "file", AccountID: in.AccountID,
			AccountName: p.byID[in.AccountID].Name, Type: in.Type, OccurredOn: in.OccurredOn, AmountCents: in.AmountCents,
			Remark: in.Remark, CategoryID: in.CategoryID, CategoryName: categoryName(p.cats, in.CategoryID),
		}}
		switch {
		case err != nil || row.txID != "" && seen[row.txID] > 1:
			r.Status, r.Reason = "invalid", "无效字段或交易编号重复"
		case row.refundOfTxID != "":
			refunds = append(refunds, row)
		default:
			primary = append(primary, row)
		}
		p.lines = append(p.lines, r)
	}
	rowC := c
	if p.req.DryRun {
		if _, err := c.Q.Exec("savepoint csv_dry_run"); err != nil {
			return nil, err
		}
		tmp := *c
		tmp.DB = nil
		rowC = &tmp
	}
	ordered := append(primary, refunds...)
	matcher, err := p.newSkyMatcher(c, ordered)
	if err != nil {
		return nil, err
	}
	for _, row := range ordered {
		if parent := row.refundOfTxID; parent != "" && seen[parent] > 0 && (seen[parent] > 1 || matcher.parents[parent].id == 0) {
			line := &p.lines[row.lineNo-2]
			line.Status, line.Reason = "invalid", "原支出编号重复或无法确认，不能关联退款"
			continue
		}
		if err := p.routeSkyRow(rowC, matcher, row); err != nil {
			return nil, err
		}
	}
	if p.req.DryRun {
		if _, err := c.Q.Exec("rollback to csv_dry_run"); err != nil {
			return nil, err
		}
		if _, err := c.Q.Exec("release csv_dry_run"); err != nil {
			return nil, err
		}
	}
	return p.finish(c)
}
