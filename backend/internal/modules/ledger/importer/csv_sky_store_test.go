package importer

import (
	"database/sql"
	"strconv"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

type skyRawQuery = db.Query

type skyCountingQuery struct {
	skyRawQuery
	calls int
}

func (q *skyCountingQuery) Query(stmt string, args ...any) (*sql.Rows, error) {
	q.calls++
	return q.skyRawQuery.Query(stmt, args...)
}

func TestSkyCSVBoundedLookup(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/lookup.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if _, err = d.RW.Exec(`insert into accounts(name,type) values('bank','bank');
		with recursive nums(n) as (select 1 union all select n+1 from nums where n<10000)
		insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at)
		select 'income',n,1,date('2000-01-01','+'||n||' days'),'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z' from nums`); err != nil {
		t.Fatal(err)
	}
	base := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, n := range []int{36, skyChunk*2 + 1} {
		var rows []parsedCSVRow
		var lines []ImportBatchLine
		for i := 1; i <= n; i++ {
			day := base.AddDate(0, 0, i).Format(time.DateOnly)
			row := parsedCSVRow{txID: strconv.Itoa(i), origin: digest(i), input: Input{OccurredOn: day}}
			rows = append(rows, row)
			lines = append(lines, ImportBatchLine{BillPreviewRow: BillPreviewRow{Status: "imported", TransactionID: int64(i)}, skyKey: row.skyKey(), Fingerprint: digest(day), created: Transaction{CreatedAt: "2026-01-01T00:00:00Z"}})
		}
		if err := saveSkyReceipts(d.RW, lines); err != nil {
			t.Fatal(err)
		}
		q := &skyCountingQuery{skyRawQuery: d.RO}
		receipts, err := skyReceipts(q, rows)
		if err != nil || len(receipts) != n {
			t.Fatalf("receipts=%d, err=%v", len(receipts), err)
		}
		found, err := skyTransactions(q, rows, receipts)
		if err != nil || len(found) != n || q.calls > 3*((n+skyChunk-1)/skyChunk) {
			t.Fatalf("found=%d queries=%d err=%v", len(found), q.calls, err)
		}
		t.Logf("10000 live, %d file rows, %d unique candidates, %d SELECTs", n, len(found), q.calls)
	}
}
