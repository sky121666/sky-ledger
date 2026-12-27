package ops

import (
	"encoding/json"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

var clearOrder = strings.Fields("duplicate_ignore_rules sync_operations import_batches batches inventory_items records lendings plans budgets recurring templates account_logs requests transactions tags accounts")

type demoAcc struct {
	name, typ, icon, note string
	initCents, limitCents int64
	id, bal               int64
}

func clearBusiness(q db.Query) error {
	if err := lockBusiness(q); err != nil {
		return err
	}
	if err := prepareReplacement(q); err != nil {
		return err
	}
	for _, t := range clearOrder {
		if _, e := q.Exec("delete from " + t); e != nil {
			return e
		}
	}
	var count int
	if e := q.QueryRow("select count(*) from categories").Scan(&count); e != nil {
		return e
	}
	if count == 0 {
		return catalog.Seed(q)
	}
	return nil
}

func ensureDemoCategories(q db.Query) (map[string]int64, map[string]string, error) {
	defaults := "餐饮:utensils 交通:car 购物:shopping-bag 居住:home 医疗:stethoscope 娱乐:gamepad-2 教育:graduation-cap 饮品:coffee 工资:briefcase 礼金:gift 投资:trending-up"
	for i, v := range strings.Fields(defaults) {
		name, icon, _ := strings.Cut(v, ":")
		typ := "expense"
		if i >= 8 {
			typ = "income"
		}
		if _, e := q.Exec("insert into categories(name,type,icon,sort_order,is_default) values(?,?,?,?,1) on conflict (type,name) do nothing", name, typ, icon, i); e != nil {
			return nil, nil, e
		}
	}
	rows, e := q.Query("select id,name,icon from categories")
	if e != nil {
		return nil, nil, e
	}
	defer rows.Close()
	ids, icons := map[string]int64{}, map[string]string{}
	for rows.Next() {
		var id int64
		var name, icon string
		if e = rows.Scan(&id, &name, &icon); e != nil {
			return nil, nil, e
		}
		ids[name], icons[name] = id, icon
	}
	return ids, icons, rows.Err()
}

func addDemoTx(q db.Query, accs []*demoAcc, catIDs map[string]int64, catIcons map[string]string, stamp, typ string, amount int64, fromIdx, toIdx int, catName, date, remark string, tags []string) error {
	if amount <= 0 {
		return nil
	}
	from := accs[fromIdx]
	var toID, catID any
	catIcon := ""
	if typ == "transfer" {
		toID = accs[toIdx].id
	} else {
		catID, catIcon = catIDs[catName], catIcons[catName]
	}
	if tags == nil {
		tags = []string{}
	}
	tagJSON, _ := json.Marshal(tags)
	txID, e := db.Insert(q,
		"insert into transactions(type,amount_cents,account_id,to_account_id,category_id,tags,occurred_on,remark,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?)",
		typ, amount, from.id, toID, catID, string(tagJSON), date, remark, stamp, stamp,
	)
	if e != nil {
		return e
	}
	delta := amount
	if typ != "income" {
		delta = -amount
	}
	if from.typ == "credit" || from.typ == "loan" {
		delta = -delta
	}
	from.bal += delta
	if _, e = q.Exec("update accounts set balance_cents=? where id=?", from.bal, from.id); e != nil {
		return e
	}
	if _, e = q.Exec(
		"insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) values(?,?,?,?,?,?,?,?,?)",
		from.id, txID, typ, delta, date, remark, catName, catIcon, stamp,
	); e != nil {
		return e
	}
	if typ == "transfer" {
		to := accs[toIdx]
		td := amount
		if to.typ == "credit" || to.typ == "loan" {
			td = -amount
		}
		to.bal += td
		if _, e = q.Exec("update accounts set balance_cents=? where id=?", to.bal, to.id); e != nil {
			return e
		}
		if _, e = q.Exec(
			"insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) values(?,?,?,?,?,?,?,?,?)",
			to.id, txID, typ, td, date, remark, "", "transfer", stamp,
		); e != nil {
			return e
		}
	}
	return nil
}

func requireEmptyLedger(q db.Query) error {
	if err := lockBusiness(q); err != nil {
		return err
	}
	tests := []string{"exists(select 1 from categories where is_default=0)"}
	for _, table := range slices.Concat(clearOrder, db.BusinessTablesV8()) {
		if table == "tags" {
			tests = append(tests, "exists(select 1 from tags where name not in ('可报销','出差','聚餐','固定开支','大促囤货','冲动消费'))")
			continue
		}
		tests = append(tests, "exists(select 1 from "+table+")")
	}
	var used bool
	if err := q.QueryRow("select " + strings.Join(tests, " or ")).Scan(&used); err != nil {
		return err
	}
	if used {
		return errs.Conflict("当前账本已有数据，请在设置中浏览独立示例账本")
	}
	return nil
}

func seedDemoData(c *httpx.C) (int, error) {
	q, now, stamp := c.Q, c.Now, c.Stamp()
	if e := requireEmptyLedger(q); e != nil {
		return 0, e
	}
	catIDs, catIcons, e := ensureDemoCategories(q)
	if e != nil {
		return 0, e
	}
	accs := []*demoAcc{
		{name: "招行储蓄卡", typ: "bank", icon: "landmark", initCents: 3200000, note: "工资主卡"},
		{name: "支付宝", typ: "wallet", icon: "wallet", initCents: 350000, note: "日常支付"},
		{name: "微信零钱", typ: "wallet", icon: "coins", initCents: 180000, note: "餐饮社交"},
		{name: "现金钱包", typ: "cash", icon: "banknote", initCents: 120000, note: "随身零钱"},
		{name: "招行信用卡", typ: "credit", icon: "credit-card", initCents: 0, limitCents: 5000000, note: "消费返现"},
	}
	for i, a := range accs {
		a.bal = a.initCents
		a.id, e = db.Insert(q,
			"insert into accounts(name,type,icon,initial_balance_cents,balance_cents,credit_limit_cents,note,is_archived,sort_order) values(?,?,?,?,?,?,?,0,?)",
			a.name, a.typ, a.icon, a.initCents, a.bal, a.limitCents, a.note, i,
		)
		if e != nil {
			return 0, e
		}
	}
	for _, t := range strings.Fields("日常 通勤 聚餐 固定 订阅 健康 换季 旅行") {
		if _, e = q.Exec("insert into tags(name) values(?) on conflict (name) do nothing", t); e != nil {
			return 0, e
		}
	}
	rng := rand.New(rand.NewPCG(20261219, 1))
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	firstOfCur := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, now.Location())
	txCount := 0
	record := func(typ string, amt int64, from, to int, cat, date, remark string, tags ...string) error {
		txCount++
		return addDemoTx(q, accs, catIDs, catIcons, stamp, typ, amt, from, to, cat, date, remark, tags)
	}
	curSpent, e := seedDemoYear(rng, today, firstOfCur, accs, record)
	if e != nil {
		return 0, e
	}
	if e = seedDemoExtras(q, accs, catIDs, today, firstOfCur, curSpent); e != nil {
		return 0, e
	}
	return txCount, checkBalances(q)
}
