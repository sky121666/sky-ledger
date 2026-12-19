package ops

import (
	"fmt"
	"math/rand/v2"
	"time"

	"sky-ledger/internal/platform/db"
)

type demoRecorder func(typ string, amt int64, from, to int, cat, date, remark string, tags ...string) error

func seedDemoYear(rng *rand.Rand, today, firstOfCur time.Time, accs []*demoAcc, record demoRecorder) (map[string]int64, error) {
	meals := []string{"午餐盖饭", "晚餐家常菜", "牛肉面", "周末火锅聚餐", "生鲜超市采购", "沙拉轻食"}
	shops := []string{"日用品补货", "换季衣物", "数码配件", "家居收纳", "护肤品"}
	trans := []string{"地铁通勤", "滴滴打车", "公交出行", "高铁往返"}
	coffees := []string{"冰美式拿铁", "手冲单品", "下午茶果茶", "精品豆挂耳"}
	curSpent := map[string]int64{}

	for m := -11; m <= 0; m++ {
		start := firstOfCur.AddDate(0, m, 0)
		end := start.AddDate(0, 1, -1)
		if end.After(today) {
			end = today
		}
		days := end.Day()
		dateAt := func(d int) string { return start.AddDate(0, 0, min(d, days)-1).Format(time.DateOnly) }
		ym := start.Format("2006-01")
		if e := record("income", 1850000, 0, -1, "工资", dateAt(1), ym+" 月薪到账", "固定"); e != nil {
			return nil, e
		}
		if start.Month() == 1 || start.Month() == 6 || start.Month() == 12 {
			bonus := int64(280000 + rng.IntN(220000))
			if e := record("income", bonus, 0, -1, "投资", dateAt(min(12, days)), "理财与季度奖金"); e != nil {
				return nil, e
			}
		} else if m%2 == 0 && days >= 15 {
			if e := record("income", int64(68000+rng.IntN(62000)), 1, -1, "投资", dateAt(15), "基金分红收益"); e != nil {
				return nil, e
			}
		}
		if days >= 3 {
			if e := record("expense", 420000, 0, -1, "居住", dateAt(3), "本月房租", "固定"); e != nil {
				return nil, e
			}
			if m == 0 {
				curSpent["居住"] += 420000
			}
		}
		if days >= 8 {
			util := int64(28000 + rng.IntN(16000))
			if start.Month() >= 6 && start.Month() <= 9 {
				util += 24000
			}
			if e := record("expense", util, 1, -1, "居住", dateAt(8), "水电燃气宽带", "固定"); e != nil {
				return nil, e
			}
			if m == 0 {
				curSpent["居住"] += util
			}
		}
		for d := 1; d <= days; d++ {
			dt := dateAt(d)
			if d%2 == 1 || (m == 0 && d >= days-6) {
				amt := int64(2800 + rng.IntN(6800))
				if d%7 == 0 {
					amt += 14500
				}
				if e := record("expense", amt, 1+rng.IntN(2), -1, "餐饮", dt, meals[rng.IntN(len(meals))], "日常"); e != nil {
					return nil, e
				}
				if m == 0 {
					curSpent["餐饮"] += amt
				}
			}
			if d%3 == 0 {
				amt := int64(1800 + rng.IntN(2600))
				if e := record("expense", amt, 2, -1, "饮品", dt, coffees[rng.IntN(len(coffees))], "日常"); e != nil {
					return nil, e
				}
				if m == 0 {
					curSpent["饮品"] += amt
				}
			}
			if d%4 == 0 {
				amt := int64(1400 + rng.IntN(7800))
				if e := record("expense", amt, 3-min(1, d%2), -1, "交通", dt, trans[rng.IntN(len(trans))], "通勤"); e != nil {
					return nil, e
				}
				if m == 0 {
					curSpent["交通"] += amt
				}
			}
		}
		if days >= 11 {
			shopAmt := int64(52000 + rng.IntN(48000))
			if start.Month() == 6 || start.Month() == 11 {
				shopAmt += 148000
			}
			if e := record("expense", shopAmt, 4, -1, "购物", dateAt(11), shops[rng.IntN(len(shops))], "换季"); e != nil {
				return nil, e
			}
			if m == 0 {
				curSpent["购物"] += shopAmt
			}
		}
		if days >= 14 && (m%2 == 0 || m == 0) {
			if e := record("expense", int64(12000+rng.IntN(22000)), 4, -1, "娱乐", dateAt(14), "电影与会员订阅", "订阅"); e != nil {
				return nil, e
			}
		}
		if days >= 16 && (m%3 == 0 || m == 0) {
			if e := record("expense", int64(15800+rng.IntN(28000)), 4, -1, "医疗", dateAt(16), "常备药与门诊", "健康"); e != nil {
				return nil, e
			}
		}
		if days >= 18 && (m%4 == 0 || m == 0) {
			if e := record("expense", int64(19900+rng.IntN(32000)), 1, -1, "教育", dateAt(18), "技术书籍与课程"); e != nil {
				return nil, e
			}
		}
		if m < 0 && accs[4].bal > 0 {
			if e := record("transfer", accs[4].bal, 0, 4, "", dateAt(25), "信用卡账单还款"); e != nil {
				return nil, e
			}
		}
		topUpDate := dateAt(min(22, days))
		for _, w := range []struct {
			idx          int
			low, target  int64
			remark       string
		}{
			{1, 250000, 420000, "支付宝余额转入"},
			{2, 150000, 280000, "微信零钱充值"},
			{3, 60000, 150000, "ATM 取现备用"},
		} {
			if accs[w.idx].bal < w.low {
				amt := ((w.target - accs[w.idx].bal + 9999) / 10000) * 10000
				if e := record("transfer", amt, 0, w.idx, "", topUpDate, w.remark); e != nil {
					return nil, e
				}
			}
		}
	}
	return curSpent, nil
}

func seedDemoExtras(q db.Query, accs []*demoAcc, catIDs map[string]int64, today, firstOfCur time.Time, curSpent map[string]int64) error {
	curYM, prevYM := firstOfCur.Format("2006-01"), firstOfCur.AddDate(0, -1, 0).Format("2006-01")
	if _, e := q.Exec("insert into budgets(month,category_id,limit_cents) values(?,null,1100000),(?,null,1100000)", curYM, prevYM); e != nil {
		return e
	}
	catLimits := []struct {
		name  string
		limit int64
	}{
		{"居住", 500000},
		{"餐饮", max(120000, curSpent["餐饮"]*18/10)},
		{"交通", max(30000, curSpent["交通"]*112/100)},
		{"购物", max(40000, curSpent["购物"]*92/100)},
		{"饮品", max(30000, curSpent["饮品"]*16/10)},
	}
	for _, cl := range catLimits {
		if _, e := q.Exec("insert into budgets(month,category_id,limit_cents) values(?,?,?)", curYM, catIDs[cl.name], cl.limit); e != nil {
			return e
		}
	}
	templates := []string{
		fmt.Sprintf(`{"name":"工作日午餐","type":"expense","amount_cents":3800,"account_id":%d,"category_id":%d,"tags":["日常"],"remark":"午餐"}`, accs[1].id, catIDs["餐饮"]),
		fmt.Sprintf(`{"name":"早安咖啡","type":"expense","amount_cents":2400,"account_id":%d,"category_id":%d,"tags":["日常"],"remark":"美式"}`, accs[2].id, catIDs["饮品"]),
		fmt.Sprintf(`{"name":"地铁通勤","type":"expense","amount_cents":600,"account_id":%d,"category_id":%d,"tags":["通勤"],"remark":"地铁"}`, accs[3].id, catIDs["交通"]),
	}
	for _, body := range templates {
		if _, e := q.Exec("insert into templates(body) values(?)", body); e != nil {
			return e
		}
	}
	recurs := []string{
		fmt.Sprintf(`{"name":"月度房租","type":"expense","frequency":"monthly","amount_cents":420000,"account_id":%d,"category_id":%d,"tags":["固定"],"remark":"房租"}`, accs[0].id, catIDs["居住"]),
		fmt.Sprintf(`{"name":"视频会员","type":"expense","frequency":"monthly","amount_cents":3000,"account_id":%d,"category_id":%d,"tags":["订阅"],"remark":"会员"}`, accs[4].id, catIDs["娱乐"]),
	}
	for _, body := range recurs {
		if _, e := q.Exec("insert into recurring(body) values(?)", body); e != nil {
			return e
		}
	}
	due1 := today.AddDate(0, 0, 6).Format(time.DateOnly)
	due2 := today.AddDate(0, 0, 14).Format(time.DateOnly)
	if _, e := q.Exec(
		"insert into plans(name,account_id,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date,status,note) values(?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?)",
		"MacBook Pro 分期", accs[4].id, 1440000, 960000, 120000, 12, 4, today.AddDate(0, 0, 6).Day(), due1, "active", "免息",
		"iPhone 16 Pro", accs[4].id, 960000, 720000, 40000, 24, 6, today.AddDate(0, 0, 14).Day(), due2, "active", "24期免息",
	); e != nil {
		return e
	}
	r1, e := q.Exec("insert into lendings(direction,counterparty,principal_cents,remaining_cents,due_date,status,note) values('lent','林明',300000,150000,?,'open','垫付机票')", today.AddDate(0, 0, 22).Format(time.DateOnly))
	if e != nil {
		return e
	}
	lid, _ := r1.LastInsertId()
	if _, e = q.Exec("insert into records(lending_id,amount_cents,account_id,occurred_on,remark) values(?,150000,?,?,'归还一半')", lid, accs[0].id, today.AddDate(0, -1, 0).Format(time.DateOnly)); e != nil {
		return e
	}
	if _, e = q.Exec("insert into lendings(direction,counterparty,principal_cents,remaining_cents,due_date,status,note) values('borrowed','周远',80000,0,?,'settled','拼单尾款')", today.AddDate(0, 0, -10).Format(time.DateOnly)); e != nil {
		return e
	}
	items := []struct {
		name, cat, unit, code, loc string
		med, restock               int
		qty                        float64
		expDays                    int
	}{
		{"布洛芬缓释胶囊", "常备药", "盒", "690123456001", "玄关药箱", 1, 0, 2, 5},
		{"鲜牛奶 950ml", "乳品", "瓶", "690123456002", "冷藏室", 0, 1, 1, 2},
		{"创可贴", "急救", "盒", "690123456003", "玄关药箱", 1, 0, 1, -3},
		{"维生素 C 泡腾片", "保健", "筒", "690123456004", "玄关药箱", 1, 0, 2, 95},
		{"精品挂耳咖啡", "饮品", "盒", "690123456005", "餐边柜", 0, 1, 1, 140},
		{"生理盐水喷雾", "护理", "瓶", "690123456006", "浴室柜", 1, 0, 1, 6},
		{"燕麦奶 1L", "饮品", "盒", "690123456007", "储物间", 0, 0, 4, 48},
		{"蒙脱石散", "常备药", "盒", "690123456008", "玄关药箱", 1, 0, 2, 220},
	}
	for _, it := range items {
		res, err := q.Exec("insert into inventory_items(name,category,is_medicine,barcode,unit,needs_restock,snoozed_until,note) values(?,?,?,?,?,?,'','')", it.name, it.cat, it.med, it.code, it.unit, it.restock)
		if err != nil {
			return err
		}
		iid, _ := res.LastInsertId()
		if _, err = q.Exec("insert into batches(item_id,quantity,unit,opened_on,expires_on,location,note) values(?,?,?,'',?,?,'')", iid, it.qty, it.unit, today.AddDate(0, 0, it.expDays).Format(time.DateOnly), it.loc); err != nil {
			return err
		}
	}
	return nil
}
