package catalog

import (
	. "personal-ledger/internal/platform/httpx"
	"strings"
)

func Seed(c *C) {
	for i, v := range strings.Fields("餐饮:utensils 交通:car 购物:shopping-bag 居住:home 医疗:stethoscope 娱乐:gamepad-2 教育:graduation-cap 饮品:coffee 工资:briefcase 礼金:gift 投资:trending-up") {
		n, icon, _ := strings.Cut(v, ":")
		typ := "expense"
		if i >= 8 {
			typ = "income"
		}
		c.Exec("insert into categories(name,type,icon,sort_order,is_default) values(?,?,?,?,1)", n, typ, icon, i)
	}
}
func Register(a API) {
	for _, t := range []string{"categories", "tags"} {
		a.Route("GET", "/"+t, func(c *C) any {
			if t == "tags" {
				return Items(c.Rows("select * from tags order by id"))
			}
			s := c.Query("type")
			return Items(c.Rows("select * from categories where ?='' or type=? order by sort_order,id", s, s))
		})
		a.Writes("/"+t, func(c *C) any {
			id := c.WriteID()
			f := "name"
			if t == "categories" {
				f += " icon sort_order"
				if id == 0 {
					Require(In(Str(c.B["type"]), "income expense"))
					f += " type"
				}
			}
			if id == 0 || c.B["name"] != nil {
				Require(strings.TrimSpace(Str(c.B["name"])) != "")
			}
			return c.GetRow(t, c.Save(t, id, c.B, f))
		})
		a.DeleteRow("/"+t, t)
	}
}
