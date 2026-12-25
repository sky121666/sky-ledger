package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

type seedAccountSpec struct {
	name    string
	typ     string
	icon    string
	initial int64
	limit   int64
	isDebt  bool
}

var defaultSeedAccounts = []seedAccountSpec{
	{"招商银行储蓄卡", "bank", "landmark", 18500000, 0, false},
	{"工商银行工资卡", "bank", "building-2", 9600000, 0, false},
	{"现金钱包", "cash", "banknote", 350000, 0, false},
	{"支付宝余额", "wallet", "wallet", 2800000, 0, false},
	{"微信零钱", "wallet", "message-circle", 1600000, 0, false},
	{"招商银行信用卡", "credit", "credit-card", 420000, 5000000, true},
	{"住房按揭贷款", "loan", "home", 85000000, 0, true},
}

var seedTags = []string{"餐饮", "通勤", "网购", "咖啡", "会员订阅", "医疗", "旅行", "家庭", "数码", "娱乐", "报销", "必需品"}

var expenseRemarks = []string{
	"星巴克拿铁咖啡", "瑞幸生椰拿铁", "美团外卖午餐", "盒马鲜生买菜", "滴滴快车通勤",
	"地铁交通卡充值", "京东自营数码配件", "淘宝日用百货", "山姆会员店采购", "全家便利店早餐",
	"水电燃气账单", "宽带手机话费", "电影票双人", "药店日常常备药", "宠物猫粮猫砂",
	"健身房月卡", "网易云音乐会员", "云服务器续费", "周末朋友聚餐", "加油站95号汽油",
}

var incomeRemarks = []string{
	"月度工资发放", "季度绩效奖金", "理财产品收益", "技术咨询稿费", "闲置物品转让", "年度分红派息",
}

func runSeed(ctx context.Context, cfg config, client *apiClient) error {
	conn, err := pgx.Connect(ctx, cfg.pgDSN)
	if err != nil {
		return fmt.Errorf("connect postgres: %w", err)
	}
	defer conn.Close(ctx)

	var existingTx int64
	if err := conn.QueryRow(ctx, "SELECT count(*) FROM transactions").Scan(&existingTx); err != nil {
		return fmt.Errorf("count transactions: %w", err)
	}
	if existingTx >= int64(cfg.txCount) && !cfg.forceSeed {
		fmt.Printf("[seed] main book already has %d transactions (>= %d), skipping main seed\n", existingTx, cfg.txCount)
	} else {
		if err := seedMainBook(ctx, conn, client, cfg.txCount); err != nil {
			return err
		}
	}
	return seedSecondaryBooks(ctx, client, cfg.bookCount)
}

func seedMainBook(ctx context.Context, conn *pgx.Conn, client *apiClient, txCount int) error {
	t0 := time.Now()
	fmt.Printf("[seed] preparing accounts, tags, budgets, goals, recurring for %d transactions...\n", txCount)

	// 1. Ensure accounts via API
	accts, err := client.listAccounts(ctx, "")
	if err != nil {
		return err
	}
	if len(accts) < len(defaultSeedAccounts) {
		existing := map[string]bool{}
		for _, a := range accts {
			existing[a.Name] = true
		}
		for _, spec := range defaultSeedAccounts {
			if existing[spec.name] {
				continue
			}
			_, _, err := client.do(ctx, http.MethodPost, "/api/v1/accounts", "", map[string]any{
				"name":                  spec.name,
				"type":                  spec.typ,
				"icon":                  spec.icon,
				"initial_balance_cents": spec.initial,
				"credit_limit_cents":    spec.limit,
				"note":                  "压测初始化账户",
			}, nil)
			if err != nil {
				return fmt.Errorf("create account %s: %w", spec.name, err)
			}
		}
		accts, err = client.listAccounts(ctx, "")
		if err != nil {
			return err
		}
	}

	// 2. Ensure tags via API
	for _, tg := range seedTags {
		_, _, _ = client.do(ctx, http.MethodPost, "/api/v1/tags", "", map[string]any{"name": tg}, nil)
	}

	// 3. Load categories
	cats, err := client.listCategories(ctx, "")
	if err != nil {
		return err
	}
	var expCats, incCats []apiCategory
	for _, cat := range cats {
		if cat.Type == "expense" {
			expCats = append(expCats, cat)
		} else {
			incCats = append(incCats, cat)
		}
	}
	if len(expCats) < 2 || len(incCats) < 1 {
		return fmt.Errorf("insufficient categories: expense=%d income=%d", len(expCats), len(incCats))
	}

	// 4. Create budgets (monthly + top 5 expense categories for 2026-12)
	_, _, err = client.do(ctx, http.MethodPut, "/api/v1/budgets/monthly", "", map[string]any{
		"month": "2026-12", "limit_cents": 2500000,
	}, nil)
	if err != nil {
		return fmt.Errorf("put monthly budget: %w", err)
	}
	for i := 0; i < min(5, len(expCats)); i++ {
		_, _, err = client.do(ctx, http.MethodPut, "/api/v1/budgets/categories", "", map[string]any{
			"month": "2026-12", "category_id": expCats[i].ID, "limit_cents": 500000,
		}, nil)
		if err != nil {
			return fmt.Errorf("put category budget: %w", err)
		}
	}

	// 5. Create savings goals & entries via API
	goals := []struct {
		key, name, due string
		target, saved  int64
	}{
		{"bench_goal_1", "应急备用金", "2027-06-30", 10000000, 4200000},
		{"bench_goal_2", "日本旅行基金", "2027-04-01", 3000000, 1800000},
		{"bench_goal_3", "换新笔记本", "2027-01-15", 1800000, 1200000},
	}
	for i, g := range goals {
		var created struct {
			ID      int64 `json:"id"`
			Version int64 `json:"version"`
		}
		_, _, err := client.do(ctx, http.MethodPost, "/api/v1/budgets/plans/goals", "", map[string]any{
			"client_key": g.key, "name": g.name, "target_cents": g.target, "due_on": g.due,
		}, &created)
		if err == nil && created.ID > 0 {
			_, _, _ = client.do(ctx, http.MethodPost, fmt.Sprintf("/api/v1/budgets/plans/goals/%d/entries", created.ID), "", map[string]any{
				"version": created.Version, "client_key": fmt.Sprintf("bench_goal_entry_%d", i+1),
				"amount_cents": g.saved, "occurred_on": "2026-12-01", "note": "初始存入",
			}, nil)
		}
	}

	// 6. Create recurring rules via API
	_, _, _ = client.do(ctx, http.MethodPost, "/api/v1/recurring", "", map[string]any{
		"name": "每月房租", "type": "expense", "amount_cents": 450000,
		"account_id": accts[0].ID, "category_id": expCats[0].ID,
		"frequency": "monthly", "anchor_day": 5, "auto_enabled": true,
		"next_run_on": "2027-01-05", "remark": "房租自动扣款",
	}, nil)
	_, _, _ = client.do(ctx, http.MethodPost, "/api/v1/recurring", "", map[string]any{
		"name": "每月工资", "type": "income", "amount_cents": 2800000,
		"account_id": accts[1].ID, "category_id": incCats[0].ID,
		"frequency": "monthly", "anchor_day": 10, "auto_enabled": true,
		"next_run_on": "2027-01-10", "remark": "固定薪资",
	}, nil)

	// 7. Direct high-speed PostgreSQL COPY for 100,000 transactions + account_logs + transaction_splits
	if err := bulkCopyTransactions(ctx, conn, accts, expCats, incCats, txCount); err != nil {
		return err
	}
	fmt.Printf("[seed] seeded %d transactions + logs + splits in %v\n", txCount, time.Since(t0).Round(time.Millisecond))
	return nil
}

func isDebtType(t string) bool {
	return t == "credit" || t == "loan"
}

func bulkCopyTransactions(ctx context.Context, conn *pgx.Conn, accts []apiAccount, expCats, incCats []apiCategory, txCount int) error {
	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// Reset transactional tables cleanly for deterministic dataset
	for _, stmt := range []string{
		"TRUNCATE TABLE transaction_splits, account_logs, transactions RESTART IDENTITY CASCADE",
	} {
		if _, err := tx.Exec(ctx, stmt); err != nil {
			return fmt.Errorf("truncate: %w", err)
		}
	}

	// Map account balances & metadata
	var assetIdx, debtIdx []int
	bal := make([]int64, len(accts))
	for i, a := range accts {
		var initBal int64
		if err := tx.QueryRow(ctx, "SELECT initial_balance_cents FROM accounts WHERE id=$1", a.ID).Scan(&initBal); err != nil {
			return err
		}
		bal[i] = initBal
		if isDebtType(a.Type) {
			debtIdx = append(debtIdx, i)
		} else {
			assetIdx = append(assetIdx, i)
		}
	}

	rng := rand.New(rand.NewPCG(20261225, 100000))
	startDate := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	totalDays := 1090 // 2024-01-01 .. 2026-12-25 (~3 years)

	type expRec struct {
		id         int64
		amount     int64
		accountIdx int
		occurredOn string
		catName    string
		catIcon    string
	}

	txRows := make([][]any, 0, txCount)
	logRows := make([][]any, 0, txCount+txCount/8)
	splitRows := make([][]any, 0, txCount/20)
	var refundable []expRec

	applyDelta := func(acctIdx int, rawDelta int64) int64 {
		d := rawDelta
		if isDebtType(accts[acctIdx].Type) {
			d = -d
		}
		bal[acctIdx] += d
		return d
	}

	for i := 1; i <= txCount; i++ {
		id := int64(i)
		dayOffset := (i - 1) * totalDays / txCount
		occurred := startDate.AddDate(0, 0, dayOffset)
		dateStr := occurred.Format(time.DateOnly)
		stamp := occurred.Add(time.Duration(rng.IntN(86400)) * time.Second).UTC().Format(time.RFC3339)

		roll := rng.IntN(100)
		var (
			typ          string
			amount       int64
			acctIdx      int
			toAcctIdx    = -1
			catID        *int64
			catName      string
			catIcon      string
			remark       string
			tagsJSON     = "[]"
			excl         int64
			refundOfID   *int64
			canSplit     bool
		)

		switch {
		case roll < 3 && len(refundable) > 0:
			// Linked refund (~3%)
			pick := rng.IntN(len(refundable))
			orig := refundable[pick]
			refundable[pick] = refundable[len(refundable)-1]
			refundable = refundable[:len(refundable)-1]

			typ = "income"
			amount = orig.amount
			if amount > 200 && rng.IntN(2) == 0 {
				amount = amount / 2
			}
			// Keep debt balance >= 0
			if isDebtType(accts[orig.accountIdx].Type) && bal[orig.accountIdx] < amount {
				amount = bal[orig.accountIdx]
			}
			if amount <= 0 {
				// Fallback to ordinary expense
				typ = "expense"
				amount = int64(1500 + rng.IntN(28500))
				acctIdx = assetIdx[rng.IntN(len(assetIdx))]
				cat := expCats[rng.IntN(len(expCats))]
				cid := cat.ID
				catID, catName, catIcon = &cid, cat.Name, cat.Icon
				remark = expenseRemarks[rng.IntN(len(expenseRemarks))]
			} else {
				acctIdx = orig.accountIdx
				oid := orig.id
				refundOfID = &oid
				catName, catIcon = orig.catName, orig.catIcon
				remark = "退款 · 原订单退回"
			}

		case roll < 13:
			// Income (~10%)
			typ = "income"
			acctIdx = assetIdx[rng.IntN(len(assetIdx))]
			cat := incCats[rng.IntN(len(incCats))]
			cid := cat.ID
			catID, catName, catIcon = &cid, cat.Name, cat.Icon
			amount = int64(50000 + rng.IntN(450000))
			remark = incomeRemarks[rng.IntN(len(incomeRemarks))]

		case roll < 21 && len(assetIdx) >= 2:
			// Transfer (~8%): asset->asset or asset->debt repayment
			typ = "transfer"
			acctIdx = assetIdx[rng.IntN(len(assetIdx))]
			if len(debtIdx) > 0 && rng.IntN(2) == 0 {
				cand := debtIdx[rng.IntN(len(debtIdx))]
				if bal[cand] > 10000 {
					toAcctIdx = cand
					maxPay := min(bal[cand]/2, int64(300000))
					amount = int64(5000) + rng.Int64N(max(1, maxPay-5000))
					remark = "信用卡/贷款还款"
				}
			}
			if toAcctIdx == -1 {
				toAcctIdx = assetIdx[rng.IntN(len(assetIdx))]
				if toAcctIdx == acctIdx {
					toAcctIdx = assetIdx[(acctIdx+1)%len(assetIdx)]
				}
				amount = int64(10000 + rng.IntN(200000))
				remark = "账户内部资金划转"
			}

		default:
			// Expense (~79%)
			typ = "expense"
			if len(debtIdx) > 0 && rng.IntN(4) == 0 {
				// Credit card spend (debt increases)
				acctIdx = debtIdx[0]
			} else {
				acctIdx = assetIdx[rng.IntN(len(assetIdx))]
			}
			cat := expCats[rng.IntN(len(expCats))]
			cid := cat.ID
			catID, catName, catIcon = &cid, cat.Name, cat.Icon
			amount = int64(800 + rng.IntN(48000))
			remark = expenseRemarks[rng.IntN(len(expenseRemarks))]
			if rng.IntN(25) == 0 {
				excl = 1
			}
			if rng.IntN(20) == 0 && excl == 0 && amount >= 1000 {
				canSplit = true
			} else if len(refundable) < 400 && excl == 0 && rng.IntN(10) == 0 {
				refundable = append(refundable, expRec{id, amount, acctIdx, dateStr, catName, catIcon})
			}
		}

		// Attach 1-2 realistic tags to ~45% of non-transfer transactions
		if typ != "transfer" && rng.IntN(100) < 45 {
			t1 := seedTags[rng.IntN(len(seedTags))]
			tags := []string{t1}
			if rng.IntN(3) == 0 {
				t2 := seedTags[rng.IntN(len(seedTags))]
				if t2 != t1 {
					tags = append(tags, t2)
				}
			}
			b, _ := json.Marshal(tags)
			tagsJSON = string(b)
		}

		var toAcctID *int64
		if toAcctIdx >= 0 {
			tid := accts[toAcctIdx].ID
			toAcctID = &tid
		}

		txRows = append(txRows, []any{
			id, typ, amount, accts[acctIdx].ID, toAcctID, catID,
			tagsJSON, dateStr, remark, stamp, stamp,
			excl, refundOfID,
		})

		// Account logs (strictly mirroring ledger.effect + accounts.Post)
		rawDelta := amount
		if typ != "income" {
			rawDelta = -rawDelta
		}
		d1 := applyDelta(acctIdx, rawDelta)
		logRows = append(logRows, []any{
			accts[acctIdx].ID, id, typ, d1, dateStr, remark, catName, catIcon, stamp,
		})
		if toAcctIdx >= 0 {
			d2 := applyDelta(toAcctIdx, -rawDelta)
			logRows = append(logRows, []any{
				accts[toAcctIdx].ID, id, typ, d2, dateStr, remark, catName, catIcon, stamp,
			})
		}

		// Splits (2 distinct expense categories summing to amount)
		if canSplit {
			c1 := expCats[rng.IntN(len(expCats))].ID
			c2 := expCats[(rng.IntN(len(expCats)-1)+1)%len(expCats)].ID
			if c2 == c1 {
				c2 = expCats[(0+1)%len(expCats)].ID
				if c2 == c1 {
					c2 = expCats[0].ID
				}
			}
			part1 := amount * 6 / 10
			part2 := amount - part1
			if part1 > 0 && part2 > 0 && c1 != c2 {
				splitRows = append(splitRows, []any{id, c1, part1}, []any{id, c2, part2})
			}
		}
	}

	_, err = tx.CopyFrom(
		ctx,
		pgx.Identifier{"transactions"},
		[]string{"id", "type", "amount_cents", "account_id", "to_account_id", "category_id", "tags", "occurred_on", "remark", "created_at", "updated_at", "exclude_from_stats", "refund_of_id"},
		pgx.CopyFromRows(txRows),
	)
	if err != nil {
		return fmt.Errorf("copy transactions: %w", err)
	}

	_, err = tx.CopyFrom(
		ctx,
		pgx.Identifier{"account_logs"},
		[]string{"account_id", "transaction_id", "type", "delta_cents", "occurred_on", "remark", "category_name", "category_icon", "created_at"},
		pgx.CopyFromRows(logRows),
	)
	if err != nil {
		return fmt.Errorf("copy account_logs: %w", err)
	}

	if len(splitRows) > 0 {
		_, err = tx.CopyFrom(
			ctx,
			pgx.Identifier{"transaction_splits"},
			[]string{"transaction_id", "category_id", "amount_cents"},
			pgx.CopyFromRows(splitRows),
		)
		if err != nil {
			return fmt.Errorf("copy transaction_splits: %w", err)
		}
	}

	// Update account balances
	for i, a := range accts {
		if _, err := tx.Exec(ctx, "UPDATE accounts SET balance_cents=$1 WHERE id=$2", bal[i], a.ID); err != nil {
			return fmt.Errorf("update account balance %d: %w", a.ID, err)
		}
	}

	// Sync PostgreSQL sequences
	for _, seq := range []string{
		"SELECT setval(pg_get_serial_sequence('transactions','id'), COALESCE((SELECT max(id) FROM transactions),1))",
		"SELECT setval(pg_get_serial_sequence('account_logs','id'), COALESCE((SELECT max(id) FROM account_logs),1))",
		"SELECT setval(pg_get_serial_sequence('transaction_splits','id'), COALESCE((SELECT max(id) FROM transaction_splits),1))",
	} {
		if _, err := tx.Exec(ctx, seq); err != nil {
			return fmt.Errorf("sync sequence: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}
	_, _ = conn.Exec(ctx, "ANALYZE transactions, account_logs, transaction_splits, accounts, categories, budgets")
	fmt.Printf("[seed] copied %d transactions, %d account_logs, %d splits\n", len(txRows), len(logRows), len(splitRows))
	return nil
}

func seedSecondaryBooks(ctx context.Context, client *apiClient, target int) error {
	books, err := client.listBooks(ctx)
	if err != nil {
		return fmt.Errorf("list books: %w", err)
	}
	secondary := 0
	for _, b := range books {
		if b.ID != "main" {
			secondary++
		}
	}
	if secondary >= target {
		fmt.Printf("[seed] already have %d secondary books (>= %d), skipping book creation\n", secondary, target)
		return nil
	}
	t0 := time.Now()
	kinds := []string{"personal", "family", "work", "other"}
	for i := secondary + 1; i <= target; i++ {
		var b apiBook
		_, _, err := client.do(ctx, http.MethodPost, "/api/v1/books", "", map[string]any{
			"name": fmt.Sprintf("压测子账本-%02d", i),
			"kind": kinds[i%len(kinds)],
		}, &b)
		if err != nil {
			return fmt.Errorf("create book %d: %w", i, err)
		}
		var acct apiAccount
		_, _, err = client.do(ctx, http.MethodPost, "/api/v1/accounts", b.ID, map[string]any{
			"name": "默认储蓄卡", "type": "bank", "icon": "landmark", "initial_balance_cents": 1000000,
		}, &acct)
		if err != nil {
			return fmt.Errorf("create book %s account: %w", b.ID, err)
		}
		cats, err := client.listCategories(ctx, b.ID)
		if err != nil {
			return err
		}
		var expCatID int64
		for _, c := range cats {
			if c.Type == "expense" {
				expCatID = c.ID
				break
			}
		}
		for j := 0; j < 5; j++ {
			_, _, err = client.do(ctx, http.MethodPost, "/api/v1/transactions", b.ID, map[string]any{
				"type": "expense", "amount_cents": int64(2500 + j*500),
				"account_id": acct.ID, "category_id": expCatID,
				"occurred_on": fmt.Sprintf("2026-12-%02d", 10+j),
				"remark":      fmt.Sprintf("子账本-%02d 消费 #%d", i, j+1),
			}, nil)
			if err != nil {
				return fmt.Errorf("seed book %s tx: %w", b.ID, err)
			}
		}
	}
	fmt.Printf("[seed] created & populated %d new secondary books (total=%d) in %v\n", target-secondary, target, time.Since(t0).Round(time.Millisecond))
	return nil
}
