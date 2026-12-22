// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { api, setActiveSyncUser, setOfflineState } from "./platform/bridge"
import { resetMemoryOfflineStore } from "./platform/offlineStore"
import { applyAccountsOverlay, applyBundleOverlay, applyTransactionsOverlay, syntheticTxFromItem } from "./platform/syncOverlay"
import { clearSyncMemory, enqueueOutboxCreate, enqueueOutboxDelete, hydrateOutbox, startSyncLoop } from "./platform/syncQueue"
import { applyBudgetsOverlay, applyOverviewOverlay } from "./platform/syncTotals"
import { stubOfflineDatabase } from "./test/offlineDatabase"
import type { AccountsResponse, AnalyticsOverview, BudgetsResponse, OutboxItem, WidgetsBundle } from "./types/api"

const body = {
  type: "expense" as const, amount_cents: 1850, account_id: 1, category_id: 2, occurred_on: "2026-12-18",
  remark: "咖啡", tags: [], to_account_id: null,
}
const coffee: OutboxItem = {
  op_id: "local", temp_id: -1, action: "create", status: "pending", payload: body, created_at: "2026-12-18T07:00:00Z",
}
const account = { id: 1, name: "储蓄卡", type: "bank" as const, icon: "wallet", balance_cents: 10000 }
const accounts: AccountsResponse = {
  items: [{ ...account, initial_balance_cents: 10000, credit_limit_cents: 0, note: "", is_archived: false, sort_order: 0 }],
  net_worth: { total_assets_cents: 10000, total_liabilities_cents: 0, net_assets_cents: 10000 },
}
const budget = {
  spent_cents: 0, remaining_cents: 50000, usage_percent: 0, month_progress_percent: 58,
  days_remaining: 14, daily_available_cents: 3571, status: "normal" as const,
}
const budgets: BudgetsResponse = {
  month: "2026-12", monthly: { ...budget, limit_cents: 50000 },
  categories: [{ ...budget, id: 1, category_id: 2, category_name: "餐饮", category_icon: "coffee", limit_cents: 2000, remaining_cents: 2000 }],
}
const bundle: WidgetsBundle = {
  month: "2026-12", updated_at: "2026-12-18T07:00:00Z", today_expense_cents: 0,
  month_income_cents: 0, month_expense_cents: 0, month_balance_cents: 0, tx_count: 0, savings_rate_bps: 0,
  budget: { ...budget, monthly_limit_cents: 50000 },
  sparkline_7d: [{ date: "2026-12-18", income_cents: 0, expense_cents: 0 }],
  recent_transactions: [], top_categories: [], accounts_preview: [{ ...account, is_liability: false }],
  net_worth: accounts.net_worth, alerts: { expiring_soon_count: 0, expired_count: 0, restock_count: 0, upcoming_bills_count: 0, upcoming_bills_cents: 0 },
}
const overview: AnalyticsOverview = {
  period: "month", value: "2026-12", tx_count: 0, income_cents: 0, expense_cents: 0,
  balance_cents: 0, savings_rate_bps: 0, prev_income_cents: 0, prev_expense_cents: 0,
}
const path = "widgets/bundle?month=2026-12"

afterEach(() => {
  clearSyncMemory()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

it("B2 100 元账户离线支出 18.50 元，首页、明细、账户、预算和月统计一致，取消后还原", async () => {
  stubOfflineDatabase()
  const client = new QueryClient()
  const data = {
    [path]: bundle, accounts, "accounts?include_archived=false": accounts, "budgets?month=2026-12": budgets,
    "analytics/overview?period=month&value=2026-12": overview,
    "analytics/trend?period=month&value=2026-12": { items: [{ label: "2026-12-18", income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0 }] },
    "transactions?month=2026-12": { items: [], total: 0, income_cents: 0, expense_cents: 0, page: 1, page_size: 30 },
  }
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(data[url.replace("/api/v1/", "") as keyof typeof data])))
  const stop = startSyncLoop(1, client, vi.fn())
  try {
    for (const key of Object.keys(data)) client.setQueryData([key], await api(key))
    setOfflineState(true)
    await enqueueOutboxCreate(1, "mock1", body)
    const [item] = await hydrateOutbox(1)
    const dashboard = client.getQueryData<WidgetsBundle>([path])!
    expect(dashboard).toMatchObject({
      today_expense_cents: 1850, month_expense_cents: 1850, month_balance_cents: -1850, tx_count: 1,
      accounts_preview: [{ balance_cents: 8150 }], net_worth: { net_assets_cents: 8150 },
      sparkline_7d: [{ expense_cents: 1850 }], recent_transactions: [{ amount_cents: 1850 }],
      budget: { spent_cents: 1850, usage_percent: 3, remaining_cents: 48150, daily_available_cents: 3439 },
    })
    for (const key of ["accounts", "accounts?include_archived=false"]) {
      expect(client.getQueryData([key])).toMatchObject({ items: [{ balance_cents: 8150 }], net_worth: dashboard.net_worth })
    }
    expect(client.getQueryData(["budgets?month=2026-12"])).toMatchObject({
      monthly: { spent_cents: 1850, remaining_cents: 48150, daily_available_cents: 3439 },
      categories: [{ spent_cents: 1850, remaining_cents: 150, usage_percent: 92, status: "near" }],
    })
    expect(client.getQueryData(["analytics/overview?period=month&value=2026-12"])).toMatchObject({ expense_cents: 1850, balance_cents: -1850, tx_count: 1 })
    expect(client.getQueryData(["analytics/trend?period=month&value=2026-12"])).toMatchObject({ items: [{ expense_cents: 1850, balance_cents: -1850, tx_count: 1 }] })
    expect(client.getQueryData(["transactions?month=2026-12"])).toMatchObject({ expense_cents: 1850, total: 1 })
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")))
    expect(await api(path)).toEqual(dashboard)
    await enqueueOutboxDelete(1, item.temp_id!)
    for (const [key, base] of Object.entries(data)) expect(client.getQueryData([key])).toEqual(base)
  } finally {
    stop()
    client.clear()
  }
})

it("转账影响未在首页展示的负债账户，垫付只动余额，冲突和失败项不改汇总", () => {
  const full = {
    ...accounts,
    items: [...accounts.items, { ...accounts.items[0], id: 8, type: "credit" as const, balance_cents: 5000 }],
    net_worth: { ...accounts.net_worth, total_liabilities_cents: 5000, net_assets_cents: 5000 },
  }
  const changes: OutboxItem[] = [
    { ...coffee, payload: { ...body, type: "transfer", to_account_id: 8 } },
    { ...coffee, payload: { ...body, amount_cents: 2000, exclude_from_stats: true } },
    { ...coffee, status: "conflict" }, { ...coffee, status: "error" },
  ]
  const home = applyBundleOverlay(path, bundle, changes, full)
  const page = applyAccountsOverlay(full, changes)
  expect(home.net_worth).toEqual(page.net_worth)
  expect(home.net_worth).toMatchObject({ total_assets_cents: 6150, total_liabilities_cents: 3150, net_assets_cents: 3000 })
  expect(home.tx_count).toBe(2)
  expect(home.budget.spent_cents).toBe(0)
  expect(home.month_expense_cents).toBe(0)
  expect(bundle.accounts_preview[0].balance_cents).toBe(10000)
})

it("跨月修改与退款按发生日冲减，预算花费最低为零，月度和年度储蓄率采用整数截断", () => {
  const prev = { ...syntheticTxFromItem(coffee)!, id: 8, occurred_on: "2026-11-30" }
  const items: OutboxItem[] = [
    { ...coffee, action: "update", transaction_id: 8, meta: { prev_tx: prev } },
    { ...coffee, payload: { ...body, type: "income", amount_cents: 2200, refund_of_id: 8, category_id: null }, meta: { inherited_category_id: 2 } },
    { ...coffee, payload: { ...body, type: "income", amount_cents: 4500 } },
  ]
  const summary = applyOverviewOverlay({ ...overview, prev_expense_cents: 1850 }, items)
  expect(summary).toMatchObject({ expense_cents: -350, prev_expense_cents: 0, income_cents: 4500, savings_rate_bps: 10777, tx_count: 3 })
  expect(applyOverviewOverlay({ ...overview, period: "year", value: "2026", expense_cents: 1850, tx_count: 1 }, items).balance_cents).toBe(4850)
  const home = applyBundleOverlay(path, bundle, items)
  expect(home.month_balance_cents).toBe(summary.balance_cents)
  expect(home.savings_rate_bps).toBe(summary.savings_rate_bps)
  expect(home.budget.spent_cents).toBe(0)
  expect(applyBudgetsOverlay(budgets, items).categories[0].spent_cents).toBe(0)
  expect(applyTransactionsOverlay("transactions?month=2026-12&page=2", {
    items: [], page: 2, page_size: 30, total: 33, income_cents: 0, expense_cents: 0,
  }, items)).toMatchObject({ total: 36, expense_cents: -350, income_cents: 4500, items: [] })
})
