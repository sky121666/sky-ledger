import type {
  AccountsResponse,
  OutboxItem,
  Transaction,
  TransactionsResponse,
  WidgetsBundle,
} from "@/types/api"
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
function isLiability(type?: string): boolean {
  return type === "credit" || type === "loan"
}

function accountDelta(accType: string | undefined, txType: string, amountCents: number, reverse = false): number {
  let sign = txType === "income" ? 1 : -1
  if (isLiability(accType)) sign = -sign
  if (reverse) sign = -sign
  return amountCents * sign
}

function toAccountDelta(accType: string | undefined, amountCents: number, reverse = false): number {
  let sign = 1
  if (isLiability(accType)) sign = -1
  if (reverse) sign = -sign
  return amountCents * sign
}

function syntheticTxFromItem(item: OutboxItem, prevRefundedCents = 0): Transaction | null {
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
    client_key: item.client_key ?? p.client_key,
    external_source: p.external_source,
    external_ref: p.external_ref,
    exclude_from_stats: Boolean(p.exclude_from_stats),
    refund_of_id: p.refund_of_id ?? null,
    refunded_cents: prevRefundedCents,
    suspect_of_id: null,
    _pending: true,
    created_at: item.created_at,
    updated_at: item.created_at,
  }
}

function statsDelta(tx: { type: string; amount_cents: number; exclude_from_stats?: boolean; refund_of_id?: number | null }, sign: 1 | -1) {
  if (tx.exclude_from_stats) return { inc: 0, exp: 0 }
  if (tx.type === "income") {
    if (tx.refund_of_id != null) return { inc: 0, exp: -tx.amount_cents * sign }
    return { inc: tx.amount_cents * sign, exp: 0 }
  }
  if (tx.type === "expense") return { inc: 0, exp: tx.amount_cents * sign }
  return { inc: 0, exp: 0 }
}

export function applyTransactionsOverlay(path: string, base: TransactionsResponse, items: OutboxItem[]): TransactionsResponse {
  if (!items.length || !base || !Array.isArray(base.items)) return base
  const qs = path.includes("?") ? path.slice(path.indexOf("?") + 1) : ""
  const params = new URLSearchParams(qs)
  const page = Number(params.get("page") || "1")
  const deleted = new Set(items.filter((i) => i.action === "delete" && i.transaction_id).map((i) => i.transaction_id!))
  const updates = new Map(items.filter((i) => i.action === "update" && i.transaction_id).map((i) => [i.transaction_id!, i]))
  const matchedUpdateIDs = new Set<number>()

  let incomeCents = base.income_cents
  let expenseCents = base.expense_cents
  let total = base.total
  const rows: Transaction[] = []

  for (const row of base.items) {
    if (deleted.has(row.id)) {
      total = Math.max(0, total - 1)
      const d = statsDelta(row, -1)
      incomeCents += d.inc
      expenseCents += d.exp
      continue
    }
    const upd = updates.get(row.id)
    if (upd) {
      matchedUpdateIDs.add(row.id)
      const next = syntheticTxFromItem(upd, row.refunded_cents ?? upd.meta?.prev_tx?.refunded_cents ?? 0)
      if (next) {
        const dPrev = statsDelta(row, -1)
        incomeCents += dPrev.inc
        expenseCents += dPrev.exp
        if (matchesLedgerFilters(next, params, upd.meta?.inherited_category_id)) {
          const dNext = statsDelta(next, 1)
          incomeCents += dNext.inc
          expenseCents += dNext.exp
          rows.push(next)
        } else {
          total = Math.max(0, total - 1)
        }
        continue
      }
    }
    rows.push(row)
  }

  if (page <= 1) {
    for (const [id, upd] of updates.entries()) {
      if (matchedUpdateIDs.has(id)) continue
      const tx = syntheticTxFromItem(upd, upd.meta?.prev_tx?.refunded_cents ?? 0)
      if (!tx || !matchesLedgerFilters(tx, params, upd.meta?.inherited_category_id)) continue
      rows.unshift(tx)
      total += 1
      const d = statsDelta(tx, 1)
      incomeCents += d.inc
      expenseCents += d.exp
    }
    const creates = items.filter((i) => i.action === "create")
    for (const c of creates) {
      const tx = syntheticTxFromItem(c)
      if (!tx || !matchesLedgerFilters(tx, params, c.meta?.inherited_category_id)) continue
      rows.unshift(tx)
      total += 1
      const d = statsDelta(tx, 1)
      incomeCents += d.inc
      expenseCents += d.exp
    }
  }
  const refundDeltas = computeRefundDeltas(items)
  const adjustedRows = refundDeltas.size
    ? rows.map((row) => {
        const delta = refundDeltas.get(row.id)
        if (!delta) return row
        return { ...row, refunded_cents: Math.max(0, (row.refunded_cents ?? 0) + delta) }
      })
    : rows
  adjustedRows.sort(compareTxOrder)
  const capped = base.page_size > 0 && adjustedRows.length > base.page_size ? adjustedRows.slice(0, base.page_size) : adjustedRows
  return { ...base, items: capped, total, income_cents: incomeCents, expense_cents: expenseCents }
}

function applySingleBalance(
  byId: Map<number, { type: string; balance_cents: number }>,
  tx: { type: string; amount_cents: number; account_id: number; to_account_id?: number | null },
  reverse = false,
) {
  const from = byId.get(tx.account_id)
  if (from) from.balance_cents += accountDelta(from.type, tx.type, tx.amount_cents, reverse)
  if (tx.type === "transfer" && tx.to_account_id) {
    const to = byId.get(tx.to_account_id)
    if (to) to.balance_cents += toAccountDelta(to.type, tx.amount_cents, reverse)
  }
}

export function applyAccountsOverlay(base: AccountsResponse, items: OutboxItem[]): AccountsResponse {
  if (!items.length || !base || !Array.isArray(base.items)) return base
  const origBalances = new Map(base.items.map((a) => [a.id, a.balance_cents]))
  const cloned = base.items.map((a) => ({ ...a }))
  const byId = new Map(cloned.map((a) => [a.id, a]))
  for (const item of items) {
    if (item.action === "create" && item.payload) {
      applySingleBalance(byId, item.payload)
    } else if (item.action === "delete" && item.meta?.prev_tx) {
      applySingleBalance(byId, item.meta.prev_tx, true)
    } else if (item.action === "update" && item.payload) {
      if (item.meta?.prev_tx) applySingleBalance(byId, item.meta.prev_tx, true)
      applySingleBalance(byId, item.payload)
    }
  }
  let assetDelta = 0
  let liabilityDelta = 0
  for (const acc of cloned) {
    if (acc.is_archived) continue
    const delta = acc.balance_cents - (origBalances.get(acc.id) ?? acc.balance_cents)
    if (isLiability(acc.type)) liabilityDelta += delta
    else assetDelta += delta
  }
  const totalAssets = base.net_worth.total_assets_cents + assetDelta
  const totalLiabilities = base.net_worth.total_liabilities_cents + liabilityDelta
  return {
    ...base,
    items: cloned,
    net_worth: {
      ...base.net_worth,
      total_assets_cents: totalAssets,
      total_liabilities_cents: totalLiabilities,
      net_assets_cents: totalAssets - totalLiabilities,
    },
  }
}

export function applyBundleOverlay(path: string, base: WidgetsBundle, items: OutboxItem[]): WidgetsBundle {
  if (!items.length || !base || !base.month) return base
  const params = new URLSearchParams(path.includes("?") ? path.slice(path.indexOf("?") + 1) : "")
  const targetMonth = params.get("month") || base.month
  if (targetMonth !== base.month) return base
  let income = base.month_income_cents
  let expense = base.month_expense_cents
  let count = base.tx_count
  let recent = [...(base.recent_transactions ?? [])]
  const applyTxDelta = (tx: { type: string; amount_cents: number; occurred_on: string; exclude_from_stats?: boolean; refund_of_id?: number | null }, sign: 1 | -1) => {
    if (!tx.occurred_on.startsWith(targetMonth)) return
    count = Math.max(0, count + sign)
    const d = statsDelta(tx, sign)
    income += d.inc
    expense += d.exp
  }
  for (const item of items) {
    if (item.action === "create" && item.payload) {
      applyTxDelta(item.payload, 1)
      const tx = syntheticTxFromItem(item)
      if (tx && tx.occurred_on.startsWith(targetMonth)) {
        recent.unshift({ id: tx.id, type: tx.type, amount_cents: tx.amount_cents, occurred_on: tx.occurred_on, remark: tx.remark, category_name: tx.category_name, category_icon: tx.category_icon, account_name: tx.account_name, to_account_name: tx.to_account_name })
      }
    } else if (item.action === "delete" && item.transaction_id) {
      if (item.meta?.prev_tx) applyTxDelta(item.meta.prev_tx, -1)
      recent = recent.filter((r) => r.id !== item.transaction_id)
    } else if (item.action === "update" && item.transaction_id && item.payload) {
      if (item.meta?.prev_tx) applyTxDelta(item.meta.prev_tx, -1)
      applyTxDelta(item.payload, 1)
      const tx = syntheticTxFromItem(item)
      recent = recent.filter((r) => r.id !== item.transaction_id)
      if (tx && tx.occurred_on.startsWith(targetMonth)) {
        recent.unshift({ id: tx.id, type: tx.type, amount_cents: tx.amount_cents, occurred_on: tx.occurred_on, remark: tx.remark, category_name: tx.category_name, category_icon: tx.category_icon, account_name: tx.account_name, to_account_name: tx.to_account_name })
      }
    }
  }
  recent.sort(compareTxOrder)
  return { ...base, month_income_cents: income, month_expense_cents: expense, month_balance_cents: income - expense, tx_count: count, recent_transactions: recent.slice(0, 8) }
}
