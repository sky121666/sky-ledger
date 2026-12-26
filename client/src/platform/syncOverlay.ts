import type {
  AccountsResponse,
  OutboxItem,
  Transaction,
  TransactionsResponse,
  WidgetsBundle,
} from "@/types/api"
import { createClientKey, flow, monthlyBudget, overlayBalances, overlayTrend, pendingChanges, pendingOverlayItems, ratio, statsDelta } from "./syncTotals"
import { computeRefundDeltas, matchesLedgerFilters } from "./syncOverlayHelpers"

function compareTxOrder(a: { occurred_on?: string; id?: number }, b: { occurred_on?: string; id?: number }): number {
  const byDate = (b.occurred_on ?? "").localeCompare(a.occurred_on ?? "")
  if (byDate !== 0) return byDate
  const ai = a.id ?? 0
  const bi = b.id ?? 0
  if (ai < 0 && bi >= 0) return -1
  if (ai >= 0 && bi < 0) return 1
  if (ai < 0 && bi < 0) return ai - bi
  return bi - ai
}

export function syntheticTxFromItem(item: OutboxItem, prevRefundedCents = 0): Transaction | null {
  const p = item.payload
  if (!p) return null
  const id = item.action === "create" ? (item.temp_id ?? -1) : (item.transaction_id ?? 0)
  return {
    id,
    type: p.type,
    amount_cents: p.amount_cents,
    account_id: p.account_id,
    account_name: item.meta?.account_name ?? `账户 ${p.account_id}`,
    to_account_id: p.to_account_id ?? null,
    to_account_name: item.meta?.to_account_name ?? "",
    category_id: p.category_id ?? null,
    category_name: item.meta?.category_name ?? "",
    category_icon: item.meta?.category_icon ?? "",
    tags: p.tags ?? [],
    occurred_on: p.occurred_on,
    remark: p.remark ?? "",
    client_key: item.action === "create" ? createClientKey(item) : item.client_key ?? p.client_key,
    external_source: p.external_source,
    external_ref: p.external_ref,
    exclude_from_stats: Boolean(p.exclude_from_stats),
    refund_of_id: p.refund_of_id ?? null,
    refunded_cents: prevRefundedCents,
    suspect_of_id: null,
    _pending: true,
    created_at: item.created_at,
    updated_at: item.base_updated_at || item.created_at,
  }
}

export function applyTransactionsOverlay(path: string, base: TransactionsResponse, items: OutboxItem[]): TransactionsResponse {
  if (!items.length || !base || !Array.isArray(base.items)) return base
  items = pendingOverlayItems(items, base.items)
  if (!items.length) return base
  const qs = path.includes("?") ? path.slice(path.indexOf("?") + 1) : ""
  const params = new URLSearchParams(qs)
  const page = Number(params.get("page") || "1")
  const byId = new Map(base.items.map((row) => [row.id, row]))
  const rows = new Map(byId)
  let incomeCents = base.income_cents
  let expenseCents = base.expense_cents
  let total = base.total
  // 汇总面向全部匹配记录，与正在查看哪一页无关。
  function adjust(tx: Transaction, sign: 1 | -1) {
    const d = statsDelta(tx, sign)
    incomeCents += d.inc
    expenseCents += d.exp
    total += sign
  }
  for (const item of items) {
    const visible = item.transaction_id ? byId.get(item.transaction_id) : undefined
    const prev = visible ?? item.meta?.prev_tx
    if (item.action !== "create" && prev && (visible || matchesLedgerFilters(prev, params, item.meta?.inherited_category_id))) {
      rows.delete(prev.id)
      adjust(prev, -1)
    }
    if (item.action === "delete") continue
    const next = syntheticTxFromItem(item, prev?.refunded_cents)
    if (!next || !matchesLedgerFilters(next, params, item.meta?.inherited_category_id)) continue
    adjust(next, 1)
    if (page <= 1 || visible) rows.set(next.id, next)
  }
  const visibleRows = Array.from(rows.values())
  const refundDeltas = computeRefundDeltas(items)
  const adjustedRows = refundDeltas.size
    ? visibleRows.map((row) => {
        const delta = refundDeltas.get(row.id)
        if (!delta) return row
        return { ...row, refunded_cents: Math.max(0, (row.refunded_cents ?? 0) + delta) }
      })
    : visibleRows
  adjustedRows.sort(compareTxOrder)
  const capped = base.page_size > 0 && adjustedRows.length > base.page_size ? adjustedRows.slice(0, base.page_size) : adjustedRows
  return { ...base, items: capped, total: Math.max(0, total), income_cents: incomeCents, expense_cents: expenseCents }
}

export function applyAccountsOverlay(base: AccountsResponse, items: OutboxItem[]): AccountsResponse {
  if (!items.length || !Array.isArray(base?.items) || !base.net_worth) return base
  return { ...base, ...overlayBalances(base.items, base.net_worth, pendingChanges(items)) }
}

export function applyBundleOverlay(path: string, base: WidgetsBundle, items: OutboxItem[], accounts?: AccountsResponse): WidgetsBundle {
  if (!items.length || !base?.month) return base
  const targetMonth = new URLSearchParams(path.split("?")[1]).get("month") || base.month
  if (targetMonth !== base.month) return base
  items = pendingOverlayItems(items, base.recent_transactions ?? [])
  if (!items.length) return base
  const changes = pendingChanges(items)
  const month = flow(changes, targetMonth)
  const income = base.month_income_cents + month.inc
  const expense = base.month_expense_cents + month.exp
  let recent = [...(base.recent_transactions ?? [])]
  for (const item of items) {
    if (item.transaction_id) recent = recent.filter((r) => r.id !== item.transaction_id)
    if (item.action === "delete") continue
    const tx = syntheticTxFromItem(item)
    if (tx?.occurred_on.startsWith(targetMonth)) {
      const { id, type, amount_cents, occurred_on, remark, category_name, category_icon, account_name, to_account_name } = tx
      recent.push({ id, type, amount_cents, occurred_on, remark, category_name, category_icon, account_name, to_account_name })
    }
  }
  const sparkline = overlayTrend(base.sparkline_7d ?? [], changes)
  const last = sparkline.at(-1)
  const today = last?.date ?? last?.label ?? base.updated_at?.slice(0, 10)
  const todayDelta = today ? flow(changes, today).exp : 0
  const preview = base.accounts_preview ?? []
  // 首页仅提供前六个账户。使用完整账户快照计算未出现在预览中的账户对净资产的影响。
  const balances = accounts?.net_worth && Array.isArray(accounts.items)
    ? overlayBalances(accounts.items, accounts.net_worth, changes)
    : overlayBalances(preview, base.net_worth, changes)
  const byId = new Map(balances.items.map((row) => [row.id, row.balance_cents]))
  return {
    ...base,
    month_income_cents: income,
    month_expense_cents: expense,
    month_balance_cents: income - expense,
    savings_rate_bps: ratio(income - expense, income, 10000),
    tx_count: Math.max(0, base.tx_count + month.count),
    today_expense_cents: (base.today_expense_cents ?? 0) + todayDelta,
    sparkline_7d: sparkline,
    month_trend: base.month_trend ? overlayTrend(base.month_trend, changes) : undefined,
    budget: base.budget && monthlyBudget(base.budget, expense),
    net_worth: balances.net_worth,
    accounts_preview: preview.map((a) => ({ ...a, balance_cents: byId.get(a.id) ?? a.balance_cents })),
    recent_transactions: recent.sort(compareTxOrder).slice(0, 5),
  }
}
