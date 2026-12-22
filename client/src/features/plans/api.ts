import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { cents, invalidateDomainQueries, notify } from "@/core"
import { api } from "@/platform/bridge"

type Period = "weekly" | "monthly" | "yearly"
export const periods: Record<Period, string> = { weekly: "每周", monthly: "每月", yearly: "每年" }
export type Subscription = {
  id: number
  name: string
  amount_cents: number
  frequency: Period
  anchor_on: string
  reminder_days: number
  status: "active" | "paused" | "cancelled"
  next_on: string
  remind: boolean
  has_recurring: boolean
  version: number
}
export type Candidate = Pick<Subscription, "name" | "amount_cents" | "frequency" | "anchor_on" | "next_on"> & { last_on: string }
export type Goal = {
  id: number
  name: string
  target_cents: number
  saved_cents: number
  completed: boolean
  due_on: string
  version: number
  entries: { id: number; goal_id: number; amount_cents: number; occurred_on: string; note: string; revoked: boolean }[]
}
export type Preview = {
  month: string
  next_month: string
  preview_token: string
  items: {
    budget_id: number
    category_id: number
    name: string
    limit_cents: number
    spent_cents: number
    amount_cents: number
    applied_cents: number
    target_id: number
    before_cents: number
    after_cents: number
  }[]
}

const root = "budgets/plans/"
export function usePlanQuery<T>(resource: string) {
  const path = root + resource
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<T>,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: resource === "subscriptions" ? 300_000 : false,
  })
}

export const useSubscriptions = () => usePlanQuery<{ items: Subscription[]; today: string }>("subscriptions")

export type Write = { path: string; method?: "POST" | "PUT"; body: object }

export function usePlanWrite() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(build: () => Write, done?: () => void) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const { path, method = "POST", body } = build()
      await api(root + path, method, body)
      await invalidateDomainQueries("budgets")
      done?.()
      notify("已保存")
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, submit }
}

export function readAmount(form: FormData) {
  const value = cents(String(form.get("amount")))
  if (value <= 0) throw Error("请输入大于零的金额")
  return value
}
