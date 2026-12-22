import { useQuery } from "@tanstack/react-query"
import { evalMoneyCents } from "@/core"
import { api } from "@/platform/bridge"
import type { InstallmentPlan, LendingItem, LiabilitiesOverview, ListResponse } from "@/types/api"
export const tabs = { plans: "信用与分期", lendings: "借入与借出" }
export type Tab = keyof typeof tabs
export type Entry = InstallmentPlan | LendingItem
export type OpenEditor = (row?: Entry, pay?: boolean) => void
export function currentDueCents(plan: InstallmentPlan) {
  const { remaining_cents: remaining, installment_cents: installment, total_periods: periods } = plan
  if (plan.status === "paid" || remaining <= 0 || installment <= 0) return 0
  const paid = plan.total_cents - remaining
  // Match installment.Schedule.DueCents, including a rounding difference in the last period.
  if (periods > 1 && Math.floor(paid / installment) >= periods - 1) return remaining
  return Math.min(remaining, installment - (paid % installment))
}
export function amount(value: string) {
  const result = evalMoneyCents(value)
  if (result <= 0) throw Error("金额必须大于零")
  return result
}
export function endpoint(tab: Tab, row?: Entry, pay = false) {
  return "liabilities/" + tab + (row ? "/" + row.id : "") + (pay ? (tab === "plans" ? "/pay" : "/repay") : "")
}
export function useLiabilityOverview() {
  const path = "liabilities/overview"
  return useQuery<LiabilitiesOverview>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<LiabilitiesOverview>,
    placeholderData: (prev) => prev,
  })
}
export function useInstallmentPlans() {
  const path = endpoint("plans")
  return useQuery<ListResponse<InstallmentPlan>>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<ListResponse<InstallmentPlan>>,
    placeholderData: (prev) => prev,
  })
}
export function useLendings() {
  const path = endpoint("lendings")
  return useQuery<ListResponse<LendingItem>>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<ListResponse<LendingItem>>,
    placeholderData: (prev) => prev,
  })
}
