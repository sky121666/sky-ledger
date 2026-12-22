import type { ComponentType } from "react"

export type ToolModule = { Tool: ComponentType; SubscriptionNotice?: ComponentType }

// 仅发现业务模块的公开入口，不加载私有页面或已在主导航静态引入的旧模块。
export const modules = import.meta.glob<ToolModule>([
  "../features/*/index.ts",
  "!../features/{accounts,analytics,budgets,identity,inventory,ledger,liabilities,settings,workspace}/index.ts",
])
