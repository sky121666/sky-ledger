import type {
  AccountType, AnalyticsOverview, BudgetStatus, BudgetSummary, BudgetsResponse,
  NetWorthSummary, OutboxItem, OutboxPayload, Transaction, TrendPoint,
} from "@/types/api"

type Change = { tx: OutboxPayload; sign: 1 | -1; categoryId?: number | null }
type Flow = { inc: number; exp: number; count: number }

// 对齐同步接口：优先使用 payload 里的非空键，其次使用操作键。
export function createClientKey(item: OutboxItem) {
  return item.payload?.client_key?.trim() || item.client_key?.trim()
}

// 仅凭当前响应中的正式交易去重，避免用其他时点的快照抵消尚未入账的新增。
export function pendingOverlayItems(items: OutboxItem[], remote: Partial<Transaction>[]) {
  const keys = new Set<string>()
  for (const row of remote) {
    const key = row.client_key?.trim()
    if (key && (row.id ?? 0) > 0 && !row._pending) keys.add(key)
  }
  return items.filter((item) => {
    if (item.status !== "pending") return false
    if (item.action !== "create" || (item.temp_id ?? -1) >= 0) return true
    const key = createClientKey(item)
    return !key || !keys.has(key)
  })
}

// 账户按全历史计算，月度/每日统计按交易日期计算。编辑要先撤回原交易，再计入新交易。
export function pendingChanges(items: OutboxItem[]): Change[] {
  const changes: Change[] = []
  for (const item of items) {
    if (item.status !== "pending") continue
    if (item.action !== "create") {
      const prev = item.meta?.prev_tx
      if (!prev) continue
      changes.push({ tx: prev, sign: -1, categoryId: prev.category_id ?? (prev.refund_of_id ? item.meta?.inherited_category_id : null) })
    }
    const tx = item.payload
    if (item.action !== "delete" && tx) {
      changes.push({ tx, sign: 1, categoryId: tx.refund_of_id ? item.meta?.inherited_category_id : tx.category_id })
    }
  }
  return changes
}

export function statsDelta(tx: OutboxPayload, sign: 1 | -1) {
  const cents = tx.exclude_from_stats ? 0 : tx.amount_cents * sign
  const refund = tx.type === "income" && tx.refund_of_id != null
  return {
    inc: tx.type === "income" && !refund ? cents : 0,
    exp: refund ? -cents : tx.type === "expense" ? cents : 0,
  }
}

export function flow(changes: Change[], period: string, categoryId?: number): Flow {
  const out = { inc: 0, exp: 0, count: 0 }
  for (const change of changes) {
    if (!change.tx.occurred_on.startsWith(period) || (categoryId != null && change.categoryId !== categoryId)) continue
    const { inc, exp } = statsDelta(change.tx, change.sign)
    out.inc += inc
    out.exp += exp
    out.count += change.sign
  }
  return out
}

export function ratio(n: number, d: number, scale: number) {
  return d ? Math.trunc((n * scale) / d) || 0 : 0
}

function budgetTotals(limit: number, spent: number) {
  const spent_cents = Math.max(0, spent)
  const remaining_cents = limit - spent_cents
  const usage_percent = ratio(spent_cents, limit, 100)
  const status: BudgetStatus = !limit ? "unset" : remaining_cents < 0 ? "over" : usage_percent >= 85 ? "near" : "normal"
  return { spent_cents, remaining_cents, usage_percent, status }
}

export function monthlyBudget(base: BudgetSummary, expense: number): BudgetSummary {
  const next = budgetTotals(base.limit_cents ?? base.monthly_limit_cents ?? 0, expense)
  const daily_available_cents = base.days_remaining > 0 ? Math.trunc(Math.max(0, next.remaining_cents) / base.days_remaining) : 0
  return { ...base, ...next, daily_available_cents }
}

export function applyBudgetsOverlay(base: BudgetsResponse, items: OutboxItem[], monthExpense?: number): BudgetsResponse {
  if (!items.length || !base?.monthly || !base.month) return base
  const changes = pendingChanges(items)
  const expense = (monthExpense ?? base.monthly.spent_cents) + flow(changes, base.month).exp
  const categories = (base.categories ?? []).map((category) => {
    const spent = category.spent_cents + flow(changes, base.month, category.category_id).exp
    return { ...category, ...budgetTotals(category.limit_cents, spent) }
  })
  return { ...base, monthly: monthlyBudget(base.monthly, expense), categories }
}

export function applyOverviewOverlay(base: AnalyticsOverview, items: OutboxItem[]): AnalyticsOverview {
  if (!items.length || !base?.value || !(base.period === "year" ? /^\d{4}$/ : /^\d{4}-\d{2}$/).test(base.value)) return base
  const changes = pendingChanges(items)
  const [year, month] = base.value.split("-").map(Number)
  const prev = base.period === "year" ? String(year - 1) : new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7)
  const before = flow(changes, prev)
  const current = flow(changes, base.value)
  const income_cents = base.income_cents + current.inc
  const expense_cents = base.expense_cents + current.exp
  const balance_cents = income_cents - expense_cents
  return {
    ...base, income_cents, expense_cents, balance_cents,
    tx_count: Math.max(0, base.tx_count + current.count),
    savings_rate_bps: ratio(balance_cents, income_cents, 10000),
    prev_income_cents: base.prev_income_cents + before.inc,
    prev_expense_cents: base.prev_expense_cents + before.exp,
  }
}

export function overlayTrend(points: TrendPoint[], changes: Change[]): TrendPoint[] {
  return points.map((point) => {
    const date = point.date || point.label
    if (!date) return point
    const d = flow(changes, date)
    const income_cents = point.income_cents + d.inc
    const expense_cents = point.expense_cents + d.exp
    const next = { ...point, income_cents, expense_cents }
    if (point.balance_cents != null) next.balance_cents = income_cents - expense_cents
    if (point.tx_count != null) next.tx_count = Math.max(0, point.tx_count + d.count)
    return next
  })
}

type Balance = { id: number; type: AccountType; balance_cents: number; is_archived?: boolean }

export function overlayBalances<T extends Balance>(accounts: T[], worth: NetWorthSummary, changes: Change[]) {
  const deltas = new Map<number, number>()
  const add = (id: number, cents: number) => deltas.set(id, (deltas.get(id) ?? 0) + cents)
  for (const { tx, sign } of changes) {
    const cents = tx.amount_cents * sign
    add(tx.account_id, tx.type === "income" ? cents : -cents)
    if (tx.type === "transfer" && tx.to_account_id) add(tx.to_account_id, cents)
  }
  const net_worth = { ...worth }
  const byType = new Map<AccountType, number>()
  const items = accounts.map((account) => {
    const liability = account.type === "credit" || account.type === "loan"
    const delta = (deltas.get(account.id) ?? 0) * (liability ? -1 : 1)
    if (!account.is_archived) {
      if (liability) net_worth.total_liabilities_cents += delta
      else net_worth.total_assets_cents += delta
      byType.set(account.type, (byType.get(account.type) ?? 0) + delta)
    }
    return { ...account, balance_cents: account.balance_cents + delta }
  })
  net_worth.net_assets_cents = net_worth.total_assets_cents - net_worth.total_liabilities_cents
  if (worth.by_type) net_worth.by_type = worth.by_type.map((b) => ({ ...b, balance_cents: b.balance_cents + (byType.get(b.type) ?? 0) }))
  return { items, net_worth }
}
