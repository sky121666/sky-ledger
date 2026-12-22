import { syntheticTxFromItem } from "@/platform/syncOverlay"
import type { OutboxItem, Transaction } from "@/types/api"

export function pendingTransaction(item: OutboxItem): Transaction | undefined {
  if (item.status !== "pending" || item.action === "delete") return
  if (item.action === "create" ? (item.temp_id ?? 0) >= 0 : (item.transaction_id ?? 0) <= 0) return
  const tx = syntheticTxFromItem(item, item.meta?.prev_tx?.refunded_cents)
  if (!tx) return
  if (item.action === "update") tx.updated_at = item.base_updated_at || item.meta?.prev_tx?.updated_at || ""
  return tx
}

export function canEditTransaction(tx: Transaction) {
  return Number.isSafeInteger(tx.id) && tx.id !== 0 &&
    Number.isSafeInteger(tx.amount_cents) && tx.amount_cents > 0 &&
    Number.isSafeInteger(tx.account_id) && tx.account_id > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(tx.occurred_on) && Boolean(tx.updated_at) &&
    (tx.type === "expense" || tx.type === "income" || (tx.type === "transfer" && !!tx.to_account_id)) &&
    tx.category_id !== undefined && Array.isArray(tx.tags)
}
