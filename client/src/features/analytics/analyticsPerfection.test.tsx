// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import { AnalyticsSubView } from "./AnalyticsPanels"
import { Analytics } from "./Page"
import { CategoryDonutCard } from "./CategoryDonutCard"
import { TagAnalyticsCard } from "./TagAnalyticsCard"
import { buildAnalyticsQuery } from "./api"

const month = { period: "month", monthValue: "2024-02" } as const
const food = { category_id: 2, name: "餐饮", icon: "wallet", amount_cents: 500, percent: 100 }
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname}{search}</output>
}

function mount(children: ReactNode, path = "/analytics", hidden = false) {
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, hide_amounts: hidden } }}>
        <MemoryRouter initialEntries={[path]}>{children}<Location /></MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
  )
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const location = () => screen.getByTestId("location").textContent!
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

it.each(["expense", "income"])("缺少 %s 缓存时不显示虚假流向，重试重新加载两侧", async missing => {
  let offline = true
  const api = vi.spyOn(bridge, "api").mockImplementation(async path => {
    if (offline && path.endsWith(missing)) throw Error("offline")
    const row = path.endsWith("expense") ? food : { ...food, category_id: 1, name: "工资", amount_cents: 800 }
    return { items: [row], total_cents: row.amount_cents }
  })
  mount(<AnalyticsSubView view="flow" {...month} />)
  await screen.findByText("资金流向暂不可用")
  expect(screen.queryByText(/动用存款/)).toBeNull()
  offline = false
  click("重试")
  await screen.findByText("本期储蓄")
  for (const type of ["expense", "income"]) {
    expect(api.mock.calls.filter(([path]) => path.endsWith("type=" + type))).toHaveLength(2)
  }
})

it("自定义日期和快捷区间写入 URL，日历可切回月度", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  mount(<Analytics />, "/analytics?month=2024-02")
  click("自定义")
  expect(location()).toMatch(/period=custom&start=\d{4}-\d{2}-\d{2}&end=\d{4}-\d{2}-\d{2}/)
  click("近 7 天")
  const params = new URL(location(), "https://example.test").searchParams
  expect(Date.parse(params.get("end")!) - Date.parse(params.get("start")!)).toBe(6 * 86400000)
  click("日历")
  await screen.findByText("收支日历仅支持按月或按年查看")
  click("切回月度日历")
  expect(location()).toBe("/analytics?month=2024-02&view=calendar")
  expect(screen.getByText("月度").closest("button")?.getAttribute("aria-pressed")).toBe("true")
})

it("非法日期、倒序和超过 366 天均不请求，闰年完整区间可用", () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  mount(<Analytics />, "/analytics?period=custom&start=2024-02-31&end=2024-12-31")
  screen.getByText("请选择有效的开始和结束日期")
  const setStart = (value: string) => fireEvent.change(screen.getByLabelText("开始日期"), { target: { value } })
  setStart("2025-01-01")
  screen.getByText("开始日期不能晚于结束日期")
  setStart("2023-12-31")
  screen.getByText("日期区间不能超过 366 天")
  expect(api).not.toHaveBeenCalled()
  setStart("2024-01-01")
  expect(api).toHaveBeenCalledWith("analytics/overview?period=custom&start=2024-01-01&end=2024-12-31")
  expect(buildAnalyticsQuery("custom", "2024-02")).toBe("?period=custom&start=2024-02-01&end=2024-02-29")
})

it("分类趋势切换 6 和 12 个月，遮罩金额并按窗口打开明细", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({
    total_cents: 12345, avg_cents: 2057,
    items: [{ month: "2024-01", amount_cents: 12345, tx_count: 1 }, { month: "2024-02", amount_cents: 0, tx_count: 0 }],
  })
  mount(<CategoryDonutCard {...month} flowType="expense" rows={[food]} totalCents={500}
    onFlowTypeChange={vi.fn()} />, "/analytics", true)
  click("查看餐饮近月趋势")
  const dialog = within(await screen.findByRole("dialog"))
  for (const months of [6, 12]) {
    if (months === 12) click("12 个月")
    await dialog.findByText("峰值月份")
    expect(api).toHaveBeenCalledWith(`analytics/category-trend?category_id=2&type=expense&months=${months}&end_month=2024-02`)
    expect(dialog.getAllByText("••••", { selector: "strong" })).toHaveLength(2)
    expect(dialog.queryByText(/¥/)).toBeNull()
  }
  click("查看该分类明细 →")
  expect(location()).toBe("/ledger?start=2023-03-01&end=2024-02-29&category_id=2")
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("自定义标签显示底部细进度条，链接保留区间", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [{ tag: "通勤", amount_cents: 500, percent: 80, tx_count: 1 }] })
  mount(<TagAnalyticsCard monthValue="2024-02" period="custom" start="2024-01-20" end="2024-02-10" />)
  const link = (await screen.findByText("#通勤")).closest("a")!
  expect(api).toHaveBeenCalledWith("analytics/tags?period=custom&start=2024-01-20&end=2024-02-10&type=expense")
  expect(link.innerHTML).not.toContain("inset-y-0.5")
  const bar = link.querySelector<HTMLElement>("[style]")!
  expect(bar.parentElement?.className).toContain("h-[5px]")
  expect(bar.style.width).toBe("100%")
  expect(link.search).toContain("&start=2024-01-20&end=2024-02-10")
})
