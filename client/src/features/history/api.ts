import { useQuery } from "@tanstack/react-query"
import { invalidateDomainQueries } from "@/core"
import { api } from "@/platform/bridge"
import type { Transaction } from "@/types/api"

export type HistoryAction = "rollback" | "restore" | "purge"
export type HistoryEvent = {
  id: number
  transaction_id: number
  action: "create" | "update" | "delete" | "merge" | "undo" | "rollback" | "restore"
  before: Transaction | null
  after: Transaction | null
  changes: string[]
  recorded_at: string
  expires_at: string
  preview_token: string
  can_rollback: boolean
  can_restore: boolean
}

export type HistoryData = {
  current: Transaction | null
  items: HistoryEvent[]
  total: number
}

export type Selection = { event: HistoryEvent; current: Transaction | null; action: HistoryAction }

export const pageSize = 12

export function useHistoryRead<T>(path: string) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api(path),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function canApply({ action, event, current }: Selection) {
  const prior = event.before
  if (!prior || !prior.updated_at || prior.id !== event.transaction_id || !event.preview_token?.trim()) return false
  if (action === "rollback") return !!current?.updated_at && current.id === prior.id && event.can_rollback
  return !current && !event.after && (action === "purge" || (event.action === "delete" && event.can_restore))
}

export async function applyHistory(selection: Selection) {
  if (!canApply(selection)) throw Error("版本信息不完整，请刷新后重新选择")
  const { event, action, current } = selection
  const path = `transactions/${event.transaction_id}/${action}`
  await api(path, "POST", {
    version_id: event.id,
    preview_token: event.preview_token,
    base_updated_at: (current ?? event.before)?.updated_at,
    confirm: action,
  })
  await invalidateDomainQueries(path)
}
