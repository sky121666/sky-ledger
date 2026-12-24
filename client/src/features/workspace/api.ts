import { useApiQuery } from "@/core"
import type { WidgetId, WidgetsBundle } from "@/types/api"

export const WIDGET_LINKS: Partial<Record<WidgetId, string>> = {
  monthly_flow: "/ledger",
  budget: "/budgets",
  spending: "/analytics",
  recent: "/ledger",
  net_worth: "/accounts",
  savings_goals: "/tools/plans?tab=goals",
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

export function useWorkspaceBundle(ym: string) {
  return useApiQuery<WidgetsBundle>(`widgets/bundle?month=${ym}`)
}

function preferredSpan(id: WidgetId) {
  if (id === "inventory_alerts" || id === "liabilities_due") return 6
  return id === "recent" || id === "monthly_flow" || id === "accounts" ? 7 : 5
}

export function getWidgetSpan(id: WidgetId, index: number, list: WidgetId[]): 5 | 6 | 7 | 12 {
  const partner = list[index % 2 ? index - 1 : index + 1]
  if (!partner) return 12
  const span = preferredSpan(id)
  return span + preferredSpan(partner) === 12 ? span : 6
}
