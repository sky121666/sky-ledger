import { useApiQuery } from "@/core"
import type { WidgetId, WidgetsBundle } from "@/types/api"

export const WIDGET_TITLES: Record<WidgetId, string> = {
  monthly_flow: "本月结余",
  budget: "本月预算",
  spending: "支出去向",
  recent: "最近交易",
  net_worth: "净资产",
  accounts: "账户余额",
  inventory_alerts: "物品提醒",
  liabilities_due: "近期待还",
}

export const WIDGET_LINKS: Partial<Record<WidgetId, string>> = {
  monthly_flow: "/ledger",
  budget: "/budgets",
  spending: "/analytics",
  recent: "/ledger",
  net_worth: "/accounts",
  accounts: "/accounts",
  inventory_alerts: "/inventory",
  liabilities_due: "/liabilities",
}

export function getWidgetHref(id: WidgetId, ym: string): string {
  const base = WIDGET_LINKS[id]
  if (!base) return "/"
  if (id === "monthly_flow" || id === "budget" || id === "spending" || id === "recent") {
    return `${base}?month=${encodeURIComponent(ym)}`
  }
  return base
}

export const ALL_WIDGET_IDS = Object.keys(WIDGET_TITLES) as WidgetId[]

export function useWorkspaceBundle(ym: string) {
  return useApiQuery<WidgetsBundle>(`widgets/bundle?month=${ym}`)
}

export function getWidgetSpan(id: WidgetId, index: number, list: WidgetId[]): 5 | 6 | 7 | 12 {
  if (id === "inventory_alerts" || id === "liabilities_due") {
    const prev = list[index - 1]
    const next = list[index + 1]
    const paired =
      (prev === "inventory_alerts" || prev === "liabilities_due") ||
      (next === "inventory_alerts" || next === "liabilities_due")
    return paired ? 6 : 12
  }
  const isLastOdd = index === list.length - 1 && index % 2 === 0
  if (isLastOdd) return 12
  return ([7, 5, 5, 7] as const)[index % 4]
}
