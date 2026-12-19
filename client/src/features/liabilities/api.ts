import { evalMoneyCents } from "@/core"
import type { InstallmentPlan, LendingItem } from "@/types/api"
export const tabs = { plans: "信用与分期", lendings: "借入与借出" }
export type Tab = keyof typeof tabs
export type Entry = InstallmentPlan | LendingItem
export type OpenEditor = (row: Entry, pay?: boolean) => void
export function amount(value: string) {
  const result = evalMoneyCents(value)
  if (result <= 0) throw Error("金额必须大于零")
  return result
}
export function endpoint(tab: Tab, row?: Entry, pay = false) {
  return "liabilities/" + tab + (row ? "/" + row.id : "") + (pay ? (tab === "plans" ? "/pay" : "/repay") : "")
}
