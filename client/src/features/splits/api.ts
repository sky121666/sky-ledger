import { useQuery } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import { getSyncStatus } from "@/platform/syncQueue"
import type { Category, OutboxItem, Transaction } from "@/types/api"

export type SplitItem = { category_id: number; amount_cents: number }
export type Detail = { transaction: Transaction; items: SplitItem[]; refund_versions: Record<string, string> }
type Options = { total: number; items: (Transaction & { split_count: number })[] }

export const pageSize = 10
export const detailKey = (id: number) => ["splits", "detail", id]
const detailPath = (id: number) => `transactions/${id}/splits`

export function useSplitOptions(page: number, search: string, splitOnly: boolean) {
  const params = new URLSearchParams({
    page: String(page), page_size: String(pageSize), q: search.trim(), split_only: splitOnly ? "1" : "0",
  })
  return useQuery<Options>({
    queryKey: ["splits", "options", params.toString()],
    queryFn: () => api(`splits?${params}`),
  })
}

export function useSplitDetail(id: number) {
  return useQuery<Detail>({
    queryKey: detailKey(id),
    queryFn: () => api(detailPath(id)),
    staleTime: 0,
  })
}

export function useSplitCategories() {
  return useQuery<{ items: Category[] }>({
    queryKey: ["categories"],
    queryFn: () => api("categories"),
  })
}

export function isPending(detail: Detail, queue: OutboxItem[]) {
  const id = detail.transaction.id
  return queue.some((op) =>
    op.transaction_id === id || op.payload?.refund_of_id === id ||
    (op.transaction_id != null && Object.hasOwn(detail.refund_versions, op.transaction_id)),
  )
}

export function saveSplits(detail: Detail, items?: SplitItem[]): Promise<Detail> {
  const { transaction, refund_versions } = detail
  if (isPending(detail, getSyncStatus().items)) throw Error("交易或退款有本机变更，请完成同步后再拆分")
  const version = { base_updated_at: transaction.updated_at, refund_versions }
  const path = detailPath(transaction.id)
  return items ? api(path, "PUT", { ...version, items }) : api(path, "DELETE", version)
}
