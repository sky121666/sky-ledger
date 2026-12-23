import type { WidgetId } from "@/types/api"

export const WIDGET_TITLES: Record<WidgetId, string> = {
  monthly_flow: "近 7 日收支",
  budget: "本月预算",
  spending: "支出去向",
  recent: "最近交易",
  net_worth: "净资产",
  accounts: "账户余额",
  inventory_alerts: "物品提醒",
  liabilities_due: "近期待还",
}

export const ALL_WIDGET_IDS = Object.keys(WIDGET_TITLES) as WidgetId[]
