import type { ComponentType } from "react"

export type ToolModule =
  | { Tool: ComponentType; SubscriptionNotice?: ComponentType }
  | (typeof import("@/features/cards") & { SubscriptionNotice?: never })

// 仅发现工具的公开入口，排除主导航页面和共享功能。
export const modules = import.meta.glob<ToolModule>([
  "../features/*/index.ts",
  "!../features/{accounts,analytics,budgets,identity,inventory,ledger,liabilities,settings,transactions,widgetLayout,workspace}/index.ts",
])
