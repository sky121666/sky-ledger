// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, client, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import { Budgets } from "./Page"
import { BudgetAiPlanModal } from "./BudgetAiPlanModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { MonthlyBudgetCard } from "./MonthlyBudgetCard"
import { Inventory } from "@/features/inventory"
import type { BudgetSummary, CategoryBudget } from "@/types/api"

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("预算页和物品页在请求失败且无缓存时展示错误提示与重试按钮", async () => {
  const api = vi.spyOn(bridge, "api").mockRejectedValue(new Error("当前处于离线状态且无本地缓存"))
  render(
    <MemoryRouter initialEntries={["/budgets?month=2026-03"]}>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
          <Budgets />
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  expect(await screen.findByText("预算数据暂不可用")).toBeTruthy()
  const budgetCalls = api.mock.calls.length
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  expect(api.mock.calls.length).toBeGreaterThan(budgetCalls)

  cleanup()
  client.clear()
  api.mockClear()

  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
          <Inventory />
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  expect(await screen.findByText("物品数据暂不可用")).toBeTruthy()
  const invCalls = api.mock.calls.length
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  expect(api.mock.calls.length).toBeGreaterThan(invCalls)
})

const sampleMonthly: BudgetSummary = {
  id: 1, limit_cents: 500000, monthly_limit_cents: 500000,
  spent_cents: 340000, remaining_cents: 160000, usage_percent: 68,
  status: "normal", month_progress_percent: 50, days_remaining: 15, daily_available_cents: 10667,
}

const makeCat = (id: number): CategoryBudget => ({
  id, category_id: id, category_name: `分类${id}`, category_icon: "utensils",
  limit_cents: 100000, spent_cents: 40000, remaining_cents: 60000, usage_percent: 40, status: "normal",
})

it("总预算卡在 <1024px 改为单列，右侧 3 指标等重且手机端保持 3 列横排", () => {
  const view = render(
    <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
      <MonthlyBudgetCard monthly={sampleMonthly} onEdit={vi.fn()} />
    </AppContext.Provider>,
  )
  expect(view.container.querySelector(".max-lg\\:grid-cols-1")).toBeTruthy()
  expect(view.container.querySelector(".max-sm\\:grid-cols-2")).toBeNull()
  expect(screen.getByText("本月限额")).toBeTruthy()
  expect(screen.getByText("剩 15 天")).toBeTruthy()
})

it("总预算超支时仅展示一次已超支徽章，避免与左侧状态文案重复", () => {
  render(
    <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
      <MonthlyBudgetCard
        monthly={{ ...sampleMonthly, spent_cents: 650000, remaining_cents: -150000, usage_percent: 130, status: "over" }}
        onEdit={vi.fn()}
      />
    </AppContext.Provider>,
  )
  expect(screen.getAllByText("已超支")).toHaveLength(1)
})

it("分类预算空态降级为次级按钮，虚线补位卡按平板 2 列与桌面 3 列断点显隐", () => {
  const wrap = (items: CategoryBudget[]) => (
    <MemoryRouter>
      <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
        <CategoryBudgetGrid month="2026-03" items={items} onEdit={vi.fn()} onAdd={vi.fn()} />
      </AppContext.Provider>
    </MemoryRouter>
  )
  const view = render(wrap([]))
  expect(view.container.querySelector(".btn-primary-key")).toBeNull()

  view.rerender(wrap([makeCat(1), makeCat(2)]))
  const filler = screen.getByRole("button", { name: "添加分类预算" })
  expect(filler.className).toContain("hidden lg:flex")
  expect(filler.className).toContain("rounded-[var(--radius-card)] sky-squircle")

  view.rerender(wrap([makeCat(1), makeCat(2), makeCat(3)]))
  expect(screen.getByRole("button", { name: "添加分类预算" }).className).toContain("hidden md:max-lg:flex")

  view.rerender(wrap([1, 2, 3, 4, 5, 6].map(makeCat)))
  expect(screen.queryByRole("button", { name: "添加分类预算" })).toBeNull()
})

it("AI 预算规划弹窗失败时禁用一键应用并支持重试，成功后复选框带无障碍属性且按钮位于 footer", async () => {
  const api = vi.spyOn(bridge, "api")
    .mockRejectedValueOnce(new Error("AI 服务暂不可用"))
    .mockResolvedValueOnce({
      source: "ai",
      summary: "建议合理控制餐饮支出",
      monthly_limit_cents: 300000,
      categories: [{ category_id: 1, category_name: "餐饮", category_icon: "utensils", avg_spent_cents: 80000, limit_cents: 100000, reason: "近月均值" }],
    })
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
        <BudgetAiPlanModal month="2026-03" onClose={vi.fn()} />
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  expect(await screen.findByText("AI 服务暂不可用")).toBeTruthy()
  const applyBtn = screen.getByRole("button", { name: "一键应用" }) as HTMLButtonElement
  expect(applyBtn.disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  const cb = await screen.findByRole("checkbox", { name: "选择餐饮" })
  expect(cb.getAttribute("aria-checked")).toBe("true")
  expect(cb.className).toContain("text-[var(--on)]")
  expect(applyBtn.disabled).toBe(false)
  expect(api).toHaveBeenCalledTimes(2)
})
