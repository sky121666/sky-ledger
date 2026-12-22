package widgets

import (
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func recentRows(q db.Query, v string) ([]recent, error) {
	return db.Select[recent](q, `select t.id,t.client_key,t.type,t.amount_cents,t.occurred_on,t.remark,coalesce(k.name,ok.name,'') category_name,coalesce(k.icon,ok.icon,'') category_icon,a.name account_name,coalesce(ta.name,'') to_account_name from transactions t join accounts a on a.id=t.account_id left join accounts ta on ta.id=t.to_account_id left join categories k on k.id=t.category_id left join transactions orig on orig.id=t.refund_of_id left join categories ok on ok.id=orig.category_id where t.occurred_on between ? and ? order by t.occurred_on desc,t.id desc limit 5`, v, v+"-99")
}

func previews(q db.Query) ([]preview, error) {
	return db.Select[preview](q, "select id,name,type,icon,balance_cents,type in ('credit','loan') is_liability from accounts where is_archived=0 order by sort_order,id limit 6")
}

func loadAlerts(c *httpx.C) (alerts, error) {
	counts, e := inventory.Counts(c)
	if e != nil {
		return alerts{}, e
	}
	due, e := liabilities.Upcoming(c)
	return alerts{counts, due}, e
}
