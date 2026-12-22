package notifications

import (
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

func TestSplitBudgetAlerts(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for _, stmt := range []string{
		"insert into accounts(id,name,type) values(1,'测试','cash')",
		"insert into categories(id,name,type) values(1,'甲','expense'),(2,'乙','expense'),(3,'丙','expense')",
		"insert into budgets(month,category_id,limit_cents) values('2026-01',1,500),('2026-01',2,300),('2026-01',3,100)",
		`insert into transactions(id,type,amount_cents,account_id,category_id,occurred_on,created_at,updated_at,refund_of_id) values
		(1,'expense',1000,1,3,'2026-01-10','','',null),
		(2,'income',100,1,null,'2026-01-11','','',1)`,
		"insert into transaction_splits(transaction_id,category_id,amount_cents) values(1,2,500),(1,1,500)",
	} {
		if _, err = d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	_, body, ok, err := buildDigest(d.RO, time.Date(2026, 1, 12, 0, 0, 0, 0, time.UTC), []string{"budget_alert"})
	if err != nil || !ok || !strings.Contains(body, "甲接近上限（90%）") || !strings.Contains(body, "乙已超支（150%）") || strings.Contains(body, "丙") {
		t.Fatal(body, err)
	}
	alerts, err := categoryAlerts(d.RO, "2026-01", map[int64]bool{2: true})
	if err != nil || len(alerts) != 1 || alerts[0].spent != 450 || alerts[0].ID != 2 {
		t.Fatal(alerts, err)
	}
}
