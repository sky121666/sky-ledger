package notifications

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"sync"
	"time"

	"sky-ledger/internal/platform/db"
)

// Engine dispatches realtime notification triggers synchronously in tests and through a lossless queue in the server.
type Engine struct {
	db      *db.DB
	async   bool
	pending []func()
	wake    chan struct{}
	wg      sync.WaitGroup
	mu      sync.Mutex
	closed  bool
}

var (
	activeMu      sync.RWMutex
	activeEngines = make(map[*db.DB]*Engine)
)

func NewEngine(d *db.DB, async bool) *Engine {
	e := &Engine{db: d, async: async, wake: make(chan struct{}, 1)}
	if async {
		e.wg.Add(1)
		go func() {
			defer e.wg.Done()
			e.runAsync()
		}()
	}
	// Synchronous dispatch already runs inline without a worker.
	if async {
		activeMu.Lock()
		activeEngines[d] = e
		activeMu.Unlock()
	}
	return e
}

func (e *Engine) submit(fn func()) {
	if e == nil || fn == nil {
		return
	}
	if !e.async {
		fn()
		return
	}
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return
	}
	e.pending = append(e.pending, fn)
	e.mu.Unlock()
	select {
	case e.wake <- struct{}{}:
	default:
	}
}

func (e *Engine) runAsync() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-e.wake:
		case <-ticker.C:
		}
		for {
			e.mu.Lock()
			if len(e.pending) == 0 {
				closed := e.closed
				e.mu.Unlock()
				if closed {
					return
				}
				break
			}
			fn := e.pending[0]
			e.pending[0] = nil
			e.pending = e.pending[1:]
			e.mu.Unlock()
			fn()
		}
		_ = processDueJobs(context.Background(), e.db)
	}
}

func (e *Engine) Close() {
	if e == nil {
		return
	}
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return
	}
	e.closed = true
	e.mu.Unlock()
	select {
	case e.wake <- struct{}{}:
	default:
	}
	e.wg.Wait()
	activeMu.Lock()
	if activeEngines[e.db] == e {
		delete(activeEngines, e.db)
	}
	activeMu.Unlock()
}

func getEngineFor(d *db.DB) *Engine {
	activeMu.RLock()
	e := activeEngines[d]
	activeMu.RUnlock()
	return e
}

func sendRealtime(ctx context.Context, d *db.DB, now time.Time, matchEvents []string, eventKey, title, body string) {
	roTx, err := d.RO.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return
	}
	chs, cfgs, err := listRawChannels(roTx)
	_ = roTx.Rollback()
	if err != nil || len(chs) == 0 {
		return
	}
	today := now.Format(time.DateOnly)
	stamp := now.UTC().Format(time.RFC3339)
	for i, ch := range chs {
		subscribed := false
		for _, want := range matchEvents {
			if slices.Contains(ch.Events, want) {
				subscribed = true
				break
			}
		}
		if !subscribed {
			continue
		}
		already, err := sentEventToday(d.RO, ch.ID, eventKey, today)
		if err != nil || already {
			continue
		}
		ms, sendErr := deliverWithRetry(ctx, ch.Type, cfgs[i], eventKey, title, body)
		status, errMsg := "sent", ""
		if sendErr != nil {
			status, errMsg = "failed", sendErr.Error()
			errMsg = sanitizeError(errMsg, cfgs[i])
		}
		_ = d.WithTx(ctx, func(wtx *db.Tx) error {
			return recordDelivery(wtx, ch, eventKey, title, status, errMsg, ms, stamp)
		})
	}
}

func TriggerBudgetOver(d *db.DB, now time.Time, occurredOn string, categoryID *int64) {
	if d == nil || len(occurredOn) < 7 {
		return
	}
	month := occurredOn[:7]
	var ids []int64
	if categoryID != nil {
		ids = []int64{*categoryID}
	}
	run := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		var limit, spent int64
		_ = d.RO.QueryRowContext(ctx, "select coalesce(sum(limit_cents),0) from budgets where month=? and category_id is null", month).Scan(&limit)
		if limit > 0 {
			_ = d.RO.QueryRowContext(ctx, "select coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) from transactions where substr(occurred_on,1,7)=?", month).Scan(&spent)
			if spent < 0 {
				spent = 0
			}
			if spent > limit {
				pct := spent * 100 / limit
				queueRealtime(
					d, now, []string{"budget_alert"},
					"realtime_budget:monthly:"+month,
					"预算超支提醒 · "+month,
					fmt.Sprintf("本月总预算已超支（%d%%）\n已花 %s / 限额 %s", pct, moneyStr(spent), moneyStr(limit)),
				)
			}
		}
		checkCategoryAlerts(d, now, month, ids)
	}
	if e := getEngineFor(d); e != nil {
		e.submit(run)
		return
	}
	run()
}

// TriggerCategoryAlerts checks all affected categories in a single pass.
func TriggerCategoryAlerts(d *db.DB, now time.Time, occurredOn string, ids []int64) {
	if d == nil || len(occurredOn) < 7 || len(ids) == 0 {
		return
	}
	ids = slices.Clone(ids)
	run := func() { checkCategoryAlerts(d, now, occurredOn[:7], ids) }
	if e := getEngineFor(d); e != nil {
		e.submit(run)
		return
	}
	run()
}

func checkCategoryAlerts(d *db.DB, now time.Time, month string, ids []int64) {
	if len(ids) == 0 {
		return
	}
	selected := make(map[int64]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	alerts, err := categoryAlerts(d.RO, month, selected)
	if err != nil {
		return
	}
	for _, a := range alerts {
		if a.spent <= a.Limit {
			continue
		}
		queueRealtime(d, now, []string{"budget_alert"}, fmt.Sprintf("realtime_budget:cat:%d:%s", a.ID, month),
			"分类预算超支 · "+a.Name,
			fmt.Sprintf("%s分类本月已超支（%d%%）\n已花 %s / 限额 %s", a.Name, a.percent, moneyStr(a.spent), moneyStr(a.Limit)))
	}
}

func TriggerStockZero(d *db.DB, now time.Time, itemID int64, itemName string) {
	if d == nil || itemID <= 0 {
		return
	}
	run := func() {
		queueRealtime(
			d, now, []string{"inventory_expiry"},
			fmt.Sprintf("realtime_stock_zero:%d", itemID),
			"库存归零提醒 · "+itemName,
			fmt.Sprintf("物品「%s」库存已归零，已自动加入待买清单。", itemName),
		)
	}
	if e := getEngineFor(d); e != nil {
		e.submit(run)
		return
	}
	run()
}

func TriggerRecurringSummary(d *db.DB, now time.Time, count int, summary string) {
	if d == nil || count <= 0 {
		return
	}
	today := now.Format(time.DateOnly)
	run := func() {
		queueRealtime(
			d, now, []string{"daily_summary", "liability_due"},
			"realtime_recurring:"+today,
			fmt.Sprintf("周期记账已自动入账 %d 笔", count),
			summary,
		)
	}
	if e := getEngineFor(d); e != nil {
		e.submit(run)
		return
	}
	run()
}
