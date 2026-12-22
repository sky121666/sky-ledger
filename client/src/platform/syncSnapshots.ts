import type { QueryClient } from "@tanstack/react-query"
import type { AccountsResponse, AnalyticsOverview, BudgetsResponse, ListResponse, OutboxItem, TransactionsResponse, TrendPoint, WidgetsBundle } from "@/types/api"
import { applyAccountsOverlay, applyBundleOverlay, applyTransactionsOverlay } from "./syncOverlay"
import { applyBudgetsOverlay, applyOverviewOverlay, overlayTrend, pendingChanges } from "./syncTotals"

const rawSnapshots = new Map<string, unknown>()
let accounts: AccountsResponse | undefined

export function clearSnapshots() {
  rawSnapshots.clear()
  accounts = undefined
}

function project(path: string, raw: unknown, items: OutboxItem[]) {
  if (!raw || !items.some((item) => item.status === "pending")) return raw
  switch (path.split("?")[0]) {
    case "transactions": return applyTransactionsOverlay(path, raw as TransactionsResponse, items)
    case "accounts": return applyAccountsOverlay(raw as AccountsResponse, items)
    case "widgets/bundle": return applyBundleOverlay(path, raw as WidgetsBundle, items, accounts)
    case "budgets": {
      const base = raw as BudgetsResponse
      // 预算接口将负支出截为零。若可用，跨月退款以首页保留的净支出为准。
      const bundle = rawSnapshots.get(`widgets/bundle?month=${base.month}`) as WidgetsBundle | undefined
      const expense = base.monthly?.spent_cents === 0 && bundle && bundle.month_expense_cents < 0 ? bundle.month_expense_cents : undefined
      return applyBudgetsOverlay(base, items, expense)
    }
    case "analytics/overview": return applyOverviewOverlay(raw as AnalyticsOverview, items)
    case "analytics/trend": {
      const base = raw as ListResponse<TrendPoint>
      return Array.isArray(base?.items) ? { ...base, items: overlayTrend(base.items, pendingChanges(items)) } : base
    }
    default: return raw
  }
}

export function overlaySnapshot(path: string, raw: unknown, items: OutboxItem[], client?: QueryClient | null) {
  const name = path.split("?")[0]
  if (!["transactions", "accounts", "widgets/bundle", "budgets", "analytics/overview", "analytics/trend"].includes(name)) return raw
  rawSnapshots.set(path, raw)
  if (name === "accounts") accounts = raw as AccountsResponse
  if (items.length && client && (name === "accounts" || name === "widgets/bundle")) {
    refreshSnapshots(client, items, name === "accounts" ? "widgets/bundle" : "budgets")
  }
  return project(path, raw, items)
}

export function refreshSnapshots(client: QueryClient | null, items: OutboxItem[], prefix = "") {
  if (!client) return
  for (const [path, raw] of rawSnapshots) {
    if (!path.startsWith(prefix) || client.getQueryData([path]) === undefined) continue
    try {
      client.setQueryData([path], project(path, raw, items))
    } catch {
      // 旧版快照若无法重算，留待重新请求。已提交的写入仍然成功，不应引导重复记账。
      rawSnapshots.delete(path)
      void client.invalidateQueries({ queryKey: [path], refetchType: "none" })
    }
  }
}
