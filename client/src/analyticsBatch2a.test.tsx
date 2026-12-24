// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import * as core from "./core"
import { AppContext, defaults } from "./core"
import * as bridge from "./platform/bridge"
import { NetWorthHistoryCard } from "./features/analytics/NetWorthHistoryCard"
import { TagAnalyticsCard } from "./features/analytics/TagAnalyticsCard"
import { CalendarFlowCard } from "./features/analytics/CalendarFlowCard"
import { TrendBentoCard } from "./features/analytics/TrendBentoCard"
import { CategoryDonutCard } from "./features/analytics/CategoryDonutCard"
import { RoundedBarChart, SmoothAreaChart } from "./components/bento"
import { calendarGrid } from "./features/analytics/calendarUtils"

const month = { period: "month", monthValue: "2024-02" } as const
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function Location() {
  const { pathname, search } = useLocation()
  return <output>{pathname}{search}</output>
}

function wrap(children: ReactNode, hidden = false) {
  return (
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{
        user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, hide_amounts: hidden },
      }}>
        <MemoryRouter>{children}<Location /></MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

it("净资产走势切换末点指标，并保留净资产期初变动", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({
    period: "month", value: "2024-02", start_net_cents: 1000, end_net_cents: 1500, change_cents: 500,
    items: [
      { label: "2024-02-01", assets_cents: 1500, liabilities_cents: 500, net_assets_cents: 1000 },
      { label: "2024-02-29", assets_cents: 2200, liabilities_cents: 700, net_assets_cents: 1500 },
    ],
  })
  const view = render(wrap(<NetWorthHistoryCard {...month} />))
  await screen.findByText("¥15.00")
  expect(api).toHaveBeenCalledWith("analytics/net-worth-history?period=month&value=2024-02")
  for (const [metric, value] of [["总资产", "¥22.00"], ["总负债", "¥7.00"], ["净资产", "¥15.00"]]) {
    fireEvent.click(screen.getByText(metric))
    screen.getByText(value)
    screen.getByText("+¥5.00")
  }
  view.rerender(wrap(<NetWorthHistoryCard {...month} />, true))
  expect(screen.getAllByText("••••", { selector: "strong" })).toHaveLength(2)
  expect(screen.getAllByText("••••", { selector: "svg text" }).length).toBeGreaterThan(1)
})

it("标签分析保留负净额、编码标签，并按月份或全年筛选账本", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ total_cents: 800, items: [
    { tag: "通勤", amount_cents: 1000, percent: 100, tx_count: 2 },
    { tag: "a&b", amount_cents: -200, percent: 0, tx_count: 1 },
  ] })
  const view = render(wrap(<TagAnalyticsCard {...month} />))
  await screen.findByText("#通勤")
  screen.getByText("2 笔 · 100.0%")
  screen.getByText("1 笔 · 0.0%")
  const refund = screen.getByText("−¥2.00").closest("a")!
  expect(refund.querySelector<HTMLElement>("[style]")?.style.width).toBe("0%")
  fireEvent.click(refund)
  screen.getByText("/ledger?tag=a%26b&month=2024-02")
  view.rerender(wrap(<TagAnalyticsCard {...month} period="year" />))
  fireEvent.click(screen.getByText("收入"))
  const link = await screen.findByText("#通勤")
  expect(api).toHaveBeenCalledWith("analytics/tags?period=year&value=2024&type=income")
  expect(link.closest("a")?.search).toBe("?tag=%E9%80%9A%E5%8B%A4&type=income&start=2024-01-01&end=2024-12-31")
})

it("空列表展示独立空态", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  render(wrap(<><TagAnalyticsCard {...month} /><NetWorthHistoryCard {...month} /></>))
  await screen.findByText("暂无标签数据")
  await screen.findByText("暂无净资产数据")
})

it("闰月按周一对齐，切换年度后重新选择并跳转明细", () => {
  const point = { label: "2024-02-29", income_cents: 9500, expense_cents: 1250, balance_cents: 8250, tx_count: 3 }
  expect(calendarGrid("month", month.monthValue, []).offset).toBe(3)
  const view = render(wrap(<CalendarFlowCard {...month} rows={[point]} />))
  expect(screen.getAllByRole("button")).toHaveLength(29)
  const day = screen.getAllByRole("button")[28]
  expect(day.querySelector("svg[aria-hidden='true']")).not.toBeNull()
  expect(day.textContent).toBe("29")
  fireEvent.click(screen.getByText("29"))
  expect(screen.getByRole("link", { name: "补记一笔" }).getAttribute("href")).toBe("/ledger?start=2024-02-29&end=2024-02-29&action=quick")
  screen.getByText("2024-02-29 · 3 笔")
  screen.getByText("¥82.50")
  fireEvent.click(screen.getByText("查看当日明细"))
  screen.getByText("/ledger?start=2024-02-29&end=2024-02-29")
  const year = <CalendarFlowCard {...month} period="year" rows={[{ ...point, label: "2024-02" }]} />
  view.rerender(wrap(year))
  expect(screen.getByText("−12.5").closest("button")?.textContent).toBe("2月−12.5")
  view.rerender(wrap(year, true))
  expect(screen.getAllByRole("button")).toHaveLength(12)
  expect(screen.queryByText("查看当日明细")).toBeNull()
  const february = screen.getByText("2月")
  expect(february.querySelectorAll("circle")).toHaveLength(1)
  expect(february.querySelector("span")).toBeNull()
  fireEvent.click(february)
  screen.getByText("2024-02 · 3 笔")
  expect(view.container.textContent).not.toMatch(/95|12\.5|82\.5/)
  expect(screen.getByRole("button", { name: "2024-02 收入 •••• 支出 •••• 结余 •••• 3 笔" }).textContent).toBe("2月")
  expect(screen.getAllByText("••••")).toHaveLength(3)
  fireEvent.click(screen.getByText("查看本月明细"))
  screen.getByText("/ledger?month=2024-02")
})

it("当月月初单点截断不展示未来交易余额且期初变动与展示末点一致", async () => {
  vi.spyOn(core, "todayISO").mockReturnValue("2024-02-01")
  vi.spyOn(bridge, "api").mockResolvedValue({
    period: "month", value: "2024-02", start_net_cents: 1000, end_net_cents: 9000, change_cents: 8000,
    items: [
      { label: "2024-02-01", assets_cents: 1200, liabilities_cents: 0, net_assets_cents: 1200 },
      { label: "2024-02-02", assets_cents: 9000, liabilities_cents: 0, net_assets_cents: 9000 },
    ],
  })
  render(wrap(<NetWorthHistoryCard {...month} />))
  await screen.findByText("¥12.00")
  screen.getByText("+¥2.00")
  screen.getByText("本月首日快照，暂无法绘制多日曲线")
  expect(screen.queryByText("¥90.00")).toBeNull()
})

it("首次加载不展示空网格，失败时不误报零收支", () => {
  const view = render(wrap(<CalendarFlowCard {...month} rows={[]} loading />))
  screen.getByText("加载中…")
  expect(screen.queryByRole("button")).toBeNull()
  view.rerender(wrap(<CalendarFlowCard {...month} rows={[]} failed />))
  screen.getByText("收支日历加载失败")
  expect(screen.queryByRole("button")).toBeNull()
})

it("切月时保留旧网格与选中详情，新数据到达后再切换", () => {
  vi.spyOn(core, "todayISO").mockReturnValue("2024-02-29")
  const rows = [{ label: "2024-02-29", income_cents: 500, expense_cents: 0 }]
  const view = render(wrap(<CalendarFlowCard {...month} rows={rows} />))
  const day = screen.getByRole("button", { current: "date" })
  fireEvent.click(day)
  view.rerender(wrap(<CalendarFlowCard period="month" monthValue="2024-03" rows={rows} refreshing />))
  expect(day.closest('[aria-busy="true"]')?.classList.contains("opacity-60")).toBe(true)
  expect(view.container.querySelectorAll("button")).toHaveLength(29)
  screen.getByText("2024-02-29 · — 笔")
  view.rerender(wrap(<CalendarFlowCard period="month" monthValue="2024-03" rows={[]} />))
  expect(screen.getAllByRole("button")).toHaveLength(31)
  expect(screen.queryByText("查看当日明细")).toBeNull()
})

it("分类环图合并正额尾项，跳过退款并按榜单原序双向联动", () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    category_id: i + 1, name: `分类${i}`, icon: "tag", amount_cents: i ? 100 : -50, percent: 10, tx_count: 1,
  }))
  const view = render(wrap(<CategoryDonutCard {...month} rows={rows} totalCents={750}
    flowType="expense" onFlowTypeChange={vi.fn()} />))
  const sectors = () => view.container.querySelectorAll(".recharts-pie-sector")
  expect(sectors()).toHaveLength(7)
  fireEvent.mouseEnter(sectors()[0])
  expect(screen.getAllByText("分类1").length).toBeGreaterThan(1)
  fireEvent.mouseLeave(sectors()[0])
  screen.getByText("合计")
  fireEvent.mouseEnter(screen.getByText("分类8").closest("button")!)
  expect(sectors()[6].querySelector("path")?.getAttribute("fill-opacity")).toBe("1")
  fireEvent.mouseEnter(sectors()[6])
  screen.getByText("合计")
})

it("趋势图从空态恢复后绘制网格、正均值线和掩码刻度", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 200))
  const rows = [
    { label: "2024-02-01", expense_cents: 500, income_cents: 0 },
    { label: "2024-02-02", expense_cents: 1500, income_cents: 0 },
  ]
  const view = render(wrap(<TrendBentoCard rows={rows} />))
  expect(screen.getByText("日均").textContent).toContain("¥10.00")
  fireEvent.click(screen.getByText("柱图"))
  expect(screen.getByText("日均支").textContent).toContain("¥10.00")
  view.rerender(wrap(<><SmoothAreaChart /><RoundedBarChart /></>))
  view.rerender(wrap(<><SmoothAreaChart rows={rows} /><RoundedBarChart rows={rows} /></>, true))
  expect(view.container.querySelectorAll(".recharts-cartesian-grid-horizontal")).toHaveLength(2)
  expect(view.container.querySelectorAll(".recharts-reference-line-line")).toHaveLength(2)
  expect(screen.getAllByText("••••").length).toBeGreaterThan(1)
})
