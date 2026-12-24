package ledger

import (
	"encoding/csv"
	"strings"
	"testing"
)

func TestCSVExportFilters(t *testing.T) {
	f := newRecurringFixture(t)
	_, e := f.d.RW.Exec(`insert into accounts(name,type) values('wallet','cash');
 insert into categories(name,type) values('meal','expense'),('travel','expense');
 insert into transactions(type,account_id,category_id,remark,tags,amount_cents,occurred_on,created_at,updated_at) values
 ('expense',1,1,'Cafe','["work"]',100,'2026-01-01','',''),
 ('expense',1,1,'Cafe','["work"]',200,'2026-01-02','',''),
 ('expense',2,1,'Cafe','["work"]',150,'2026-01-02','',''),
 ('expense',1,2,'Cafe','["work"]',150,'2026-01-02','',''),
 ('expense',1,1,'Cafe','["workday"]',150,'2026-01-02','',''),
 ('expense',1,1,'Tea','["work"]',150,'2026-01-02','',''),
 ('expense',1,1,'Cafe','["work"]',99,'2026-01-02','',''),
 ('expense',1,1,'Cafe','["work"]',201,'2026-01-02','',''),
 ('income',1,null,'Cafe','["work"]',150,'2026-02-01','','')`)
	if e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct{ query, ids string }{
		{"type=expense&account_id=1&category_id=1&tag=work&q=CAFE&min_amount_cents=100&max_amount_cents=200", "2,1"},
		{"type=income", "9"},
		{"month=2026-01", "8,7,6,5,4,3,2,1"},
		{"start=2026-01-02&end=2026-01-02", "8,7,6,5,4,3,2"},
		{"month=2026-01&end=2026-01-01", "1"},
		{"", "9,8,7,6,5,4,3,2,1"},
	} {
		w := f.send("GET", "/transactions/export/csv?"+tc.query, nil)
		if w.Code != 200 {
			t.Fatalf("%s: %d %s", tc.query, w.Code, w.Body.String())
		}
		rows, e := csv.NewReader(w.Body).ReadAll()
		if e != nil || len(rows) == 0 || len(rows[0]) < 12 || rows[0][11] != "tx_id" {
			t.Fatalf("csv: %v %v", rows, e)
		}
		var ids []string
		for _, row := range rows[1:] {
			ids = append(ids, row[11])
		}
		if got := strings.Join(ids, ","); got != tc.ids {
			t.Errorf("%s: got %s want %s", tc.query, got, tc.ids)
		}
	}
	for _, query := range []string{"min_amount_cents=200&max_amount_cents=100", "type=unknown", "month=2026-13"} {
		if w := f.send("GET", "/transactions/export/csv?"+query, nil); w.Code != 400 {
			t.Errorf("%s: got %d", query, w.Code)
		}
	}
}
