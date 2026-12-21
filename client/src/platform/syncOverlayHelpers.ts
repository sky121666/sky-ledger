import type { OutboxItem, Transaction } from "@/types/api"

export function matchesLedgerFilters(
  tx: Transaction,
  params: URLSearchParams,
  inheritedCategoryId?: number | null,
): boolean {
  const month = params.get("month")
  const start = params.get("start")
  const end = params.get("end")
  const type = params.get("type")
  const accountId = params.get("account_id")
  const categoryId = params.get("category_id")
  const tag = params.get("tag")
  const q = params.get("q")?.trim().toLowerCase()
  const minAmt = params.get("min_amount_cents")
  const maxAmt = params.get("max_amount_cents")
  if (month && !tx.occurred_on.startsWith(month)) return false
  if (start && tx.occurred_on < start) return false
  if (end && tx.occurred_on > end) return false
  if (type && tx.type !== type) return false
  if (accountId && String(tx.account_id) !== accountId && String(tx.to_account_id ?? "") !== accountId) return false
  if (categoryId && String(tx.category_id ?? "") !== categoryId && String(inheritedCategoryId ?? "") !== categoryId) return false
  if (tag && !(tx.tags ?? []).includes(tag)) return false
  if (minAmt && tx.amount_cents < Number(minAmt)) return false
  if (maxAmt && tx.amount_cents > Number(maxAmt)) return false
  if (q) {
    const hay = `${tx.remark} ${tx.category_name} ${tx.account_name} ${tx.to_account_name}`.toLowerCase()
    if (!hay.includes(q)) return false
  }
  return true
}

export function computeRefundDeltas(items: OutboxItem[]): Map<number, number> {
  const deltas = new Map<number, number>()
  const add = (origId: number | null | undefined, amount: number) => {
    if (!origId || origId <= 0 || !amount) return
    deltas.set(origId, (deltas.get(origId) ?? 0) + amount)
  }
  for (const item of items) {
    if (item.action === "create" && item.payload) {
      add(item.payload.refund_of_id, item.payload.amount_cents)
    } else if (item.action === "delete" && item.meta?.prev_tx) {
      add(item.meta.prev_tx.refund_of_id, -item.meta.prev_tx.amount_cents)
    } else if (item.action === "update" && item.payload) {
      if (item.meta?.prev_tx) add(item.meta.prev_tx.refund_of_id, -item.meta.prev_tx.amount_cents)
      add(item.payload.refund_of_id, item.payload.amount_cents)
    }
  }
  return deltas
}
