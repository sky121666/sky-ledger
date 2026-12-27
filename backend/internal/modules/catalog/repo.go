package catalog

import (
	"sky-ledger/internal/platform/db"
)

type defaultCategory struct {
	Name      string
	Type      string
	Icon      string
	Color     string
	SortOrder int
}

type defaultTag struct {
	Name  string
	Color string
}

// Keep the original 11 default categories first so fresh ledgers preserve
// legacy category IDs 1..11, while SortOrder defines the grouped UI order.
var defaultCategories = []defaultCategory{
	// 原始 11 项默认分类（ID 1..11）
	{Name: "餐饮", Type: "expense", Icon: "utensils", Color: "orange", SortOrder: 0},
	{Name: "交通", Type: "expense", Icon: "car", Color: "blue", SortOrder: 3},
	{Name: "购物", Type: "expense", Icon: "shopping-bag", Color: "rose", SortOrder: 4},
	{Name: "居住", Type: "expense", Icon: "home", Color: "indigo", SortOrder: 6},
	{Name: "医疗", Type: "expense", Icon: "stethoscope", Color: "rose", SortOrder: 10},
	{Name: "娱乐", Type: "expense", Icon: "gamepad-2", Color: "purple", SortOrder: 11},
	{Name: "教育", Type: "expense", Icon: "graduation-cap", Color: "blue", SortOrder: 13},
	{Name: "饮品", Type: "expense", Icon: "coffee", Color: "amber", SortOrder: 1},
	{Name: "工资", Type: "income", Icon: "briefcase", Color: "emerald", SortOrder: 18},
	{Name: "礼金", Type: "income", Icon: "gift", Color: "rose", SortOrder: 23},
	{Name: "投资", Type: "income", Icon: "trending-up", Color: "teal", SortOrder: 20},
	// 新增 10 项支出分类
	{Name: "买菜水果", Type: "expense", Icon: "apple", Color: "emerald", SortOrder: 2},
	{Name: "服饰美妆", Type: "expense", Icon: "shirt", Color: "purple", SortOrder: 5},
	{Name: "水电燃气", Type: "expense", Icon: "zap", Color: "amber", SortOrder: 7},
	{Name: "通讯网费", Type: "expense", Icon: "wifi", Color: "cyan", SortOrder: 8},
	{Name: "数码家电", Type: "expense", Icon: "smartphone", Color: "indigo", SortOrder: 9},
	{Name: "运动健身", Type: "expense", Icon: "dumbbell", Color: "teal", SortOrder: 12},
	{Name: "宠物", Type: "expense", Icon: "paw-print", Color: "amber", SortOrder: 14},
	{Name: "旅行", Type: "expense", Icon: "plane", Color: "cyan", SortOrder: 15},
	{Name: "人情社交", Type: "expense", Icon: "users", Color: "rose", SortOrder: 16},
	{Name: "会员订阅", Type: "expense", Icon: "tv", Color: "purple", SortOrder: 17},
	// 新增 3 项收入分类
	{Name: "奖金绩效", Type: "income", Icon: "award", Color: "amber", SortOrder: 19},
	{Name: "兼职副业", Type: "income", Icon: "laptop", Color: "blue", SortOrder: 21},
	{Name: "报销退款", Type: "income", Icon: "rotate-ccw", Color: "cyan", SortOrder: 22},
}

var defaultTags = []defaultTag{
	{Name: "可报销", Color: "blue"},
	{Name: "出差", Color: "indigo"},
	{Name: "聚餐", Color: "orange"},
	{Name: "固定开支", Color: "stone"},
	{Name: "大促囤货", Color: "rose"},
	{Name: "冲动消费", Color: "amber"},
}

func Seed(q db.Query) error {
	_, _, err := seedMissingDefaults(q)
	return err
}

func seedMissingDefaults(q db.Query) (int, int, error) {
	addedCats, addedTags := 0, 0
	for _, c := range defaultCategories {
		res, e := q.Exec(
			"insert into categories(name,type,icon,color,sort_order,is_default) values(?,?,?,?,?,1) on conflict(type,name) do nothing",
			c.Name, c.Type, c.Icon, c.Color, c.SortOrder,
		)
		if e != nil {
			return addedCats, addedTags, e
		}
		if n, _ := res.RowsAffected(); n > 0 {
			addedCats++
		}
	}
	for _, t := range defaultTags {
		res, e := q.Exec(
			"insert into tags(name,color) values(?,?) on conflict(name) do nothing",
			t.Name, t.Color,
		)
		if e != nil {
			return addedCats, addedTags, e
		}
		if n, _ := res.RowsAffected(); n > 0 {
			addedTags++
		}
	}
	if err := db.BackfillSyncUIDs(q); err != nil {
		return addedCats, addedTags, err
	}
	return addedCats, addedTags, nil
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
