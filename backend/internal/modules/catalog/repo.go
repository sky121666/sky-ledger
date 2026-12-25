package catalog

import (
	"strings"

	"sky-ledger/internal/platform/db"
)

func Seed(q db.Query) error {
	for i, v := range strings.Fields("餐饮:utensils 交通:car 购物:shopping-bag 居住:home 医疗:stethoscope 娱乐:gamepad-2 教育:graduation-cap 饮品:coffee 工资:briefcase 礼金:gift 投资:trending-up") {
		n, icon, _ := strings.Cut(v, ":")
		typ := "expense"
		if i >= 8 {
			typ = "income"
		}
		if _, e := q.Exec("insert into categories(name,type,icon,sort_order,is_default) values(?,?,?,?,1)", n, typ, icon, i); e != nil {
			return e
		}
	}
	return db.BackfillSyncUIDs(q)
}

func linked(q db.Query, id int64) (bool, error) {
	var used bool
	stmt := "select exists(select 1 from tags k join transactions t join json_each(t.tags) j on j.value=k.name where k.id=?)"
	if db.IsPostgres(q) {
		stmt = "select exists(select 1 from tags k join transactions t cross join lateral jsonb_array_elements_text(t.tags::jsonb) j(value) on j.value=k.name where k.id=?)"
	}
	e := q.QueryRow(stmt, id).Scan(&used)
	return used, e
}
