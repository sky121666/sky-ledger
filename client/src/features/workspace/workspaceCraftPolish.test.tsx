// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { ArcGauge, RoundedBarChart, SmoothAreaChart } from "@/components/bento"
import { TipProvider } from "@/components/ui"
import { AppContext, client, defaults, monthISO, todayISO } from "@/core"
import { AnalyticsSummaryRow } from "@/features/analytics/AnalyticsSummaryRow"
import { CategoryDonutCard } from "@/features/analytics/CategoryDonutCard"
import * as bridge from "@/platform/bridge"
import * as sync from "@/platform/syncQueue"
import type { WidgetsBundle } from "@/types/api"
import { Workspace } from "./Page"
import { WorkspaceOverview } from "./WorkspaceOverview"

function wrap(children: ReactNode) {
  return (
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
        <MemoryRouter><TipProvider>{children}</TipProvider></MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("SmoothAreaChart 与 RoundedBarChart 全零数据时不渲染小数刻度，显示零基线与温和提示", () => {
  const zeroRows = [
    { date: "2026-12-01", expense_cents: 0, income_cents: 0 },
    { date: "2026-12-02", expense_cents: 0, income_cents: 0 },
    { date: "2026-12-03", expense_cents: 0, income_cents: 0 },
  ]
  const { container } = render(wrap(
    <>
      <SmoothAreaChart rows={zeroRows} field="expense_cents" emptyText="近 7 日暂无支出记录" />
      <RoundedBarChart rows={zeroRows} />
    </>,
  ))
  expect(container.textContent).not.toMatch(/0\.01|0\.02|0\.03/)
  expect(screen.getByText("近 7 日暂无支出记录")).toBeTruthy()
  expect(screen.getByText("暂无收支记录")).toBeTruthy()
  expect(container.querySelectorAll(".sky-chart-grid-horizontal line")).toHaveLength(2)
})

it("WorkspaceOverview 保持纯粹月度 KPI，不重复绘制 7 日波浪图", () => {
  const baseBundle = {
    month: "2026-12", month_balance_cents: 2200000, month_income_cents: 2500000, month_expense_cents: 300000,
    today_expense_cents: 0, tx_count: 5, updated_at: "2026-12-10T00:00:00Z",
    sparkline_7d: [
      { date: "2026-12-04", income_cents: 0, expense_cents: 0 },
      { date: "2026-12-05", income_cents: 0, expense_cents: 400000 },
      { date: "2026-12-06", income_cents: 1200000, expense_cents: 0 },
    ],
  } as WidgetsBundle
  const { container } = render(wrap(<WorkspaceOverview data={baseBundle} current />))
  expect(container.querySelector("svg path[fill='none']")).toBeNull()
})

it("首页快记卡片不重复渲染待处理提醒栏，统一收口到全局通知铃铛", async () => {
  const month = monthISO()
  client.setQueryData([`widgets/bundle?month=${month}`], {
    month, month_balance_cents: 10000, month_income_cents: 20000, month_expense_cents: 10000,
    today_expense_cents: 0, tx_count: 1, sparkline_7d: [], recent_transactions: [], updated_at: "2026-12-10T00:00:00Z",
  })
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  vi.spyOn(sync, "useSyncStatus").mockReturnValue({
    syncing: false, pendingCount: 0, conflictCount: 0, offline: false, items: [],
  })
  render(wrap(
    <Workspace payments={{
      items: [{ hash: "p1", merchant: "咖啡", amount_cents: 1800, source: "wechat", created_at: todayISO() }],
      onConfirm: vi.fn(),
      onDismiss: vi.fn(),
    }} />,
  ))
  expect(screen.getByRole("region", { name: "快记操作台" })).toBeTruthy()
  expect(screen.queryByRole("region", { name: "待处理" })).toBeNull()
})

it("ArcGauge 仅保留纯净进度弧，不堆叠多余圆点与斜杠，同时保留月进度 title", () => {
  const { container } = render(
    <ArcGauge percent={68} pacePercent={61} paceTitle="月进度 61%" strokeWidth={10} label="68%" sub="已用" />,
  )
  expect(container.querySelectorAll("svg line")).toHaveLength(0)
  expect(container.querySelectorAll("svg circle")).toHaveLength(0)
  expect(screen.getByTitle("月进度 61%")).toBeTruthy()
})

it("统计页摘要行平板 3 卡等宽，分类构成桌面显计数且手机不重复文案", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    category_id: i + 1, name: `分类${i + 1}`, icon: "tag", amount_cents: 1000, percent: 12.5, tx_count: 1,
  }))
  const { container, rerender } = render(wrap(
    <>
      <AnalyticsSummaryRow period="month" overview={{
        period: "month", value: "2026-12", income_cents: 50000, expense_cents: 20000,
        prev_income_cents: 40000, prev_expense_cents: 18000, balance_cents: 30000, savings_rate_bps: 6000, tx_count: 8,
      }} />
      <CategoryDonutCard period="month" monthValue="2026-12" flowType="expense" rows={rows} totalCents={8000} onFlowTypeChange={vi.fn()} />
    </>,
  ))
  expect(container.querySelector(".md\\:grid-cols-3")).not.toBeNull()
  expect(screen.getByText("共 8 项")).toBeTruthy()

  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  rerender(wrap(
    <CategoryDonutCard period="month" monthValue="2026-12" flowType="expense" rows={rows} totalCents={8000} onFlowTypeChange={vi.fn()} />,
  ))
  expect(screen.getByText("8 项")).toBeTruthy()
  expect(screen.queryByText(/共 8 个分类/)).toBeNull()
})

it("WorkspaceOverview 展示本月可支配胶囊，点击展开一行构成公式", () => {
  const bundle = {
    month: "2026-12", month_balance_cents: 220000, month_income_cents: 500000, month_expense_cents: 280000,
    today_expense_cents: 0, tx_count: 3, updated_at: "2026-12-10T00:00:00Z", sparkline_7d: [],
    accounts_preview: [
      { id: 1, name: "现金", type: "cash", icon: "banknote", balance_cents: 300000, is_liability: false },
      { id: 2, name: "信用卡", type: "credit", icon: "credit-card", balance_cents: 50000, is_liability: true },
    ],
    alerts: { expiring_soon_count: 0, expired_count: 0, restock_count: 0, upcoming_bills_count: 1, upcoming_bills_cents: 80000 },
  } as unknown as WidgetsBundle
  render(wrap(<WorkspaceOverview data={bundle} current />))
  const pill = screen.getByRole("button", { name: /可支配/ })
  expect(pill.textContent).toContain("2,200.00")
  expect(pill.getAttribute("title")).toBe("活期 ¥3,000.00 - 本月待还 ¥800.00 - 固定订阅 ¥0.00")
  fireEvent.click(pill)
  expect(screen.getByText("活期 ¥3,000.00 - 本月待还 ¥800.00 - 固定订阅 ¥0.00")).toBeTruthy()
})
