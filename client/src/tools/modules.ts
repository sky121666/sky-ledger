import type { ComponentType } from "react"

export type ToolSlot =
  | "Tool" | "SubscriptionNotice" | "CashFlowTool" | "CalendarTool" | "NetWorthTool" | "TagStatsTool"
  | "GoalsTool" | "SubscriptionsTool" | "RolloverTool" | "AskTool" | "ReportTool" | "ForecastTool"
  | "TrashTool" | "FxTool" | "PortfolioTool" | "InstallmentsTool" | "LendingsTool" | "TemplatesTool" | "RecurringTool"

export type ToolModule =
  | Partial<Record<ToolSlot, ComponentType>>
  | (typeof import("@/features/cards") & { SubscriptionNotice?: never })

// 主导航和共享功能的 index.ts 会静态载入，兼有工具页的模块用独立的 tool.ts 公开路由。
export const modules = import.meta.glob<ToolModule>([
  "../features/*/index.ts",
  "!../features/{accounts,aiInbox,analytics,books,budgets,identity,inventory,ledger,liabilities,rules,settings,transactions,widgetLayout,workspace}/index.ts",
  "../features/*/tool.ts",
])
