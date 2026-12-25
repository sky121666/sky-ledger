import { useQuery } from "@tanstack/react-query"
import { api, isOffline } from "@/platform/bridge"
import { getSyncStatus } from "@/platform/syncQueue"
import type { DuplicateSuspectItem, ListResponse, Transaction } from "@/types/api"
import { pendingChange } from "./batchTransactions"

export const DUPLICATE_MESSAGES = {
  merge: "已合并去重并回滚余额",
  keep: "已保留两笔记录",
  ignore_rule: "已保留并忽略此类重复提醒",
} as const

export type DuplicateAction = keyof typeof DUPLICATE_MESSAGES

export function useDuplicateSuspects() {
  const { data } = useQuery<ListResponse<DuplicateSuspectItem>>({
    queryKey: ["transactions/duplicates"],
    staleTime: 15_000,
    queryFn: async () => {
      if (isOffline()) return { items: [] }
      try {
        return (await api("transactions/duplicates")) as ListResponse<DuplicateSuspectItem>
      } catch (e) {
        if (isOffline() || (e instanceof Error && e.message.includes("离线"))) return { items: [] }
        throw e
      }
    },
  })
  return data?.items ?? []
}

export function mergeBlocker(dup: Transaction, orig: Transaction) {
  if (!dup.updated_at?.trim() || !orig.updated_at?.trim()) return "缺少交易版本，无法合并，请刷新后核对"
  const { items, offline, storageError } = getSyncStatus()
  if (offline || storageError) return "无法核对同步状态，请恢复同步后再合并"
  if ([dup, orig].some((tx) => tx._pending || pendingChange(items, tx.id) ||
    (tx.client_key && items.some((op) => op.client_key === tx.client_key)))) {
    return "交易或关联退款有待同步变更，暂时无法合并，请先完成同步"
  }
}
