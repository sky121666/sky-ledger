// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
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
  vi.unstubAllGlobals()
})

it("单页统计无冗余视图 Tab，构成卡片内支持分类与标签切换并同步 URL", async () => {
  vi.spyOn(bridge, "api").mockImplementation(async path => {
    if (path.startsWith("analytics/tags")) return { total_cents: 500, items: [{ tag: "通勤", amount_cents: 500, percent: 100, tx_count: 1 }] }
    return { items: [] }
  })
  mount(<Analytics />, "/analytics?month=2024-02")
  for (const removed of ["流向", "日历", "净值"]) {
    expect(screen.queryByRole("button", { name: removed })).toBeNull()
  }
  fireEvent.click(await screen.findByRole("button", { name: "标签" }))
  expect(location()).toBe("/analytics?month=2024-02&view=tags")
  await screen.findByText("#通勤")
  expect(screen.getByRole("heading", { name: "标签分析" })).toBeTruthy()
  click("分类")
  expect(location()).toBe("/analytics?month=2024-02")
  expect(screen.getByRole("heading", { name: "分类构成" })).toBeTruthy()
})

it("自定义日期和快捷区间写入 URL", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  mount(<Analytics />, "/analytics?month=2024-02")
  click("自定义")
  expect(location()).toMatch(/period=custom&start=\d{4}-\d{2}-\d{2}&end=\d{4}-\d{2}-\d{2}/)
  click("近 7 天")
  const params = new URL(location(), "https://example.test").searchParams
  expect(Date.parse(params.get("end")!) - Date.parse(params.get("start")!)).toBe(6 * 86400000)
})

it("非法日期、倒序和超过 366 天均不请求，闰年完整区间可用", () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  mount(<Analytics />, "/analytics?period=custom&start=2024-02-31&end=2024-12-31")
  const errAlert = screen.getByText("请选择有效的开始和结束日期")
  expect(errAlert.parentElement?.className).toContain("md:flex-wrap")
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

it("手机点其他扇区仅合并第七项起的正额，再点取消", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const rows = Array.from({ length: 9 }, (_, i) => ({
    ...food, category_id: i, name: "分类" + i, amount_cents: i ? 100 : -50, tx_count: i, percent: i ? 12.5 : 0,
  }))
  mount(<CategoryDonutCard {...month} flowType="expense" rows={rows} totalCents={750} onFlowTypeChange={vi.fn()} />)
  const other = screen.getByRole("img", { name: "分类构成" }).querySelectorAll(".sky-chart-pie-sector")[6]
  fireEvent.click(other)
  expect(other.querySelector("path")?.getAttribute("fill-opacity")).toBe("1")
  screen.getByText("其他 · 共 2 项")
  screen.getByText("15 笔")
  screen.getByText("占比 25.0%")
  screen.getByText("−¥2.00", { selector: "strong" })
  expect(screen.queryByText("查看明细 →")).toBeNull()
  fireEvent.click(other)
  screen.getByText("合计")
  expect(screen.queryByText(/其他 · 共/)).toBeNull()
})

it.each(["expense", "income"] as const)("未分类 %s 从榜单与趋势钻取均限定类型和分类", flowType => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const rows = [{ ...food, category_id: null, name: "未分类" }]
  mount(<CategoryDonutCard {...month} flowType={flowType} rows={rows} totalCents={500} onFlowTypeChange={vi.fn()} />)
  fireEvent.click(screen.getByText("未分类"))
  for (const key of ["month", "start"]) {
    if (key === "start") {
      click("查看未分类近月趋势")
      click("查看该分类明细 →")
    }
    const url = new URL(location(), "https://example.test")
    expect(url.pathname).toBe("/ledger")
    expect(url.searchParams.get("category_id")).toBe("0")
    expect(url.searchParams.get("type")).toBe(flowType)
    expect(url.searchParams.has(key)).toBe(true)
  }
})

it.each(["categories", "overview", "trend"])("%s 失败时仅重试对应卡片", async endpoint => {
  const api = vi.spyOn(bridge, "api").mockImplementation(async path => {
    if (path.startsWith("analytics/" + endpoint) && !path.endsWith("income")) throw Error("offline")
    return { items: [] }
  })
  mount(<Analytics />, "/analytics?month=2024-02")
  const title = endpoint === "overview" ? "统计概览暂不可用" : endpoint === "trend" ? "收支趋势暂不可用" : "分类构成暂不可用"
  await screen.findByText(title)
  expect(screen.queryByText(endpoint === "overview" ? /储蓄率|^0 笔$/ : endpoint === "trend" ? /暂无趋势数据/ : /暂无分类数据/)).toBeNull()
  api.mockClear()
  click("重试")
  expect(api).toHaveBeenCalledTimes(1)
  expect(api.mock.calls[0][0]).toContain("analytics/" + endpoint)
})

it("移动端统计顶栏分为两行且支出趋势曲线采用柔红 var(--danger)", async () => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 767px)", addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.spyOn(bridge, "api").mockImplementation(async path => {
    if (path.startsWith("analytics/trend")) return { items: [
      { label: "2024-02-01", expense_cents: 500, income_cents: 0 },
      { label: "2024-02-02", expense_cents: 900, income_cents: 1200 },
    ] }
    return { items: [] }
  })
  mount(<Analytics />, "/analytics?month=2024-02")
  const customBtn = await screen.findByRole("button", { name: "自定义" })
  expect(customBtn.closest(".sky-page-bar")).toBeNull()
  expect(customBtn.parentElement?.className).toContain("w-full")
  expect(screen.getByRole("button", { name: "更多功能" }).closest(".sky-page-bar")).toBeTruthy()
  await waitFor(() => expect(document.querySelector(".sky-chart-area-curve")?.getAttribute("stroke")).toBe("var(--danger)"))
})
