import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { client, invalidateDomainQueries, notify } from "@/core"
import { api } from "@/platform/bridge"
import type { Transaction } from "@/types/api"

export const modes = { reimbursement: "报销", advance: "垫付", equal: "AA 均分", custom: "按人指定" }
export type Mode = keyof typeof modes
export interface Part {
  name: string
  amount_cents: number
}
export interface Member extends Part {
  received_cents: number
  remaining_cents: number
}
export interface Receipt extends Part {
  refund_id: number
  account_id: number
  account_name: string
  occurred_on: string
}
interface Progress {
  mode: Mode
  expected_cents: number
  received_cents: number
  remaining_cents: number
}
export interface Summary extends Progress {
  transaction_id: number
  account_name: string
  category_name: string
  remark: string
  occurred_on: string
}
export interface Plan extends Progress {
  participants: Member[]
  receipts: Receipt[]
}
export interface Detail {
  transaction: Transaction
  plan: Plan | null
  other_refunded_cents: number
  basis_cents: number
  self_cents: number
}

type Change =
  | { action: "save"; data: { mode: Mode; participants: Part[] } }
  | { action: "receive"; key: string; data: Part & { account_id: number; occurred_on: string } }
  | { action: "reverse"; data: { refund_id: number } }
  | { action: "cancel"; data?: never }

const messages = { save: "计划已保存", receive: "回款已入账", reverse: "已撤销回款", cancel: "计划已取消" }
export const sharePath = (id: number) => `transactions/${id}/sharing`

export function useSharingQuery<T>(path: string) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api(path),
    enabled: !!path,
    staleTime: 0,
    retry: false,
  })
}

export function useShareWrite(tx: Transaction) {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const path = sharePath(tx.id)
  async function submit(change: Change) {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError("")
    const base = { base_updated_at: tx.updated_at, base_refunded_cents: tx.refunded_cents ?? 0 }
    try {
      const updated: Detail = change.action === "save"
        ? await api(path, "PUT", { ...base, ...change.data })
        : await api(path + "/" + change.action, "POST", { ...base, ...change.data, confirmed: true },
          change.action === "receive" ? change.key : undefined)
      if (client.getQueryData<Detail>([path])?.transaction === tx) client.setQueryData([path], updated)
      notify(messages[change.action])
      await invalidateDomainQueries()
      return true
    } catch (e) {
      setError(e instanceof TypeError ? "网络中断，操作结果待核对。可重试或刷新查看进度。" : (e as Error).message)
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, submit, clear: () => setError("") }
}

export type Writer = ReturnType<typeof useShareWrite>
