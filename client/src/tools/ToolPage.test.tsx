// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { CommandPalette } from "@/components/bento/CommandPalette"
import { AppContext, client, defaults, invalidateDomainQueries } from "@/core"
import { Navigation } from "@/Navigation"
import { LedgerRow } from "@/features/ledger/LedgerRow"
import type { Account, Transaction } from "@/types/api"
import { ToolPage } from "./ToolPage"
import { PlanNotice } from "./ToolContent"
import { AccountShortcuts, ToolShortcuts } from "./Shortcuts"
import { tools } from "./catalog"
import { accountTools, readOrigin, toolOrigin, transactionTools } from "./context"

vi.mock("./modules", () => ({
  modules: Object.fromEntries([
    "history", "bank", "cards", "splits", "sharing", "assets", "remote", "files", "plans", "rules", "yearly",
  ].map((key) => [`../features/${key}/index.ts`, vi.fn(async () => ({
    Tool: () => <><h1>已打开 {key}</h1>{key === "cards" && <SwitchCard />}</>,
    SubscriptionNotice: () => <span>订阅提醒</span>,
  }))])),
}))

function SwitchCard() {
  const [, setParams] = useSearchParams()
  const [changed, setChanged] = useState(false)
  return <button onClick={() => { setParams({ account: "7" }, { replace: true }); setChanged(true) }}>{changed ? "已切换" : "切换账户"}</button>
}

const transaction: Transaction = {
  id: 8, type: "expense", remark: "午餐", amount_cents: 2145, account_id: 5, account_name: "储蓄卡",
  occurred_on: "2026-10-01", category_name: "餐饮", tags: [], updated_at: "2026-10-01T10:00:00Z",
  to_account_id: null, to_account_name: "", category_id: 7, category_icon: "tag", created_at: "2026-10-01T10:00:00Z",
}
const account: Account = {
  id: 5, type: "credit", name: "测试卡", note: "", icon: "card", sort_order: 0,
  initial_balance_cents: 0, balance_cents: 0, credit_limit_cents: 50000, is_archived: false,
}

function Path() {
  const location = useLocation()
  return <output data-testid="path">{location.pathname}{location.search}</output>
}

function mount(path = "/tools", child?: React.ReactNode, rail = false) {
  const quick = vi.fn()
  const prefs = { ...defaults, nav_mode: rail ? "rail" as const : "top" as const }
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 2, prefs, quick, update: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <ConfirmProvider><TipProvider>
            <Routes>
              <Route path="/tools/*" element={<ToolPage />} />
              <Route path="*" element={child ?? <div>原页面</div>} />
            </Routes>
            <Path />
          </TipProvider></ConfirmProvider>
        </MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
    { onCaughtError: () => {} },
  )
  return quick
}

function viewport(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)" ? width < 768 : query === "(min-width: 960px)" && width >= 960,
    addEventListener() {}, removeEventListener() {},
  }))
}

beforeEach(() => {
  viewport(1200)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it("只显示可用模块，支持多词、大小写和单结果回车直达，浏览列表不会预加载业务", async () => {
  mount()
  expect(screen.getAllByRole("link")).toHaveLength(11)
  expect(screen.queryByText("小票商品识别")).toBeNull()
  const input = screen.getByRole("searchbox", { name: "搜索功能" })
  fireEvent.change(input, { target: { value: "商品识别" } })
  expect(screen.getByText("没有匹配的功能")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "清空搜索" }))
  fireEvent.change(input, { target: { value: " webdav  备份 " } })
  expect(screen.getAllByRole("link")).toHaveLength(1)
  expect(screen.getByRole("link", { name: "远程备份" }).getAttribute("href")).toBe("/tools/remote")
  for (const tool of tools) expect(tool.load).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })
  expect(screen.getByTestId("path").textContent).toBe("/tools")
  fireEvent.keyDown(input, { key: "Enter" })
  expect(await screen.findByText("已打开 remote")).toBeTruthy()
  expect(screen.getByTestId("path").textContent).toBe("/tools/remote")
  for (const tool of tools) expect(tool.load).toHaveBeenCalledTimes(tool.key === "remote" ? 1 : 0)
})

it("模块不存在时回到中心，拒绝无效的来源地址", async () => {
  mount("/tools/shopping?tx=10")
  await screen.findByRole("heading", { name: "功能中心" })
  expect(screen.getByTestId("path").textContent).toBe("/tools")
  expect(readOrigin({ origin: "//other.example/" })).toBeUndefined()
  expect(toolOrigin({ pathname: "/ledger", search: "?action=quick&month=2026-12" })).toEqual({ origin: "/ledger", search: "month=2026-12" })
})

it("普通工具不会收到信用卡还款编辑器等额外属性", async () => {
  const Tool = vi.fn((_props: object) => <span>普通工具</span>)
  const load = vi.mocked(tools.find(({ key }) => key === "bank")!.load)
  load.mockResolvedValueOnce({ Tool })
  mount("/tools/bank")
  await screen.findByText("普通工具")
  expect(Tool.mock.calls[0][0]).toEqual({})
})

it("加载失败保留导航并能重新加载当前模块", async () => {
  const load = vi.mocked(tools.find(({ key }) => key === "bank")!.load)
  load.mockRejectedValueOnce(Error("offline"))
  mount("/tools/bank?account=6")
  expect(await screen.findByText("暂时无法打开此功能")).toBeTruthy()
  expect(screen.getByRole("link", { name: "功能中心" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  expect(await screen.findByText("已打开 bank")).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(2)
})

it("拒绝重复或超限的上下文 ID，明确选择后才打开工具，并保留其他参数", async () => {
  mount("/tools/files?account=9007199254740992&tx=0&tx=5&view=recent")
  expect(screen.queryByText("已打开 files")).toBeNull()
  fireEvent.click(screen.getByRole("link", { name: "重新选择" }))
  await screen.findByText("已打开 files")
  expect(screen.getByTestId("path").textContent).toBe("/tools/files?view=recent")
})

it("已保存交易的菜单按类型提供二级操作，键盘进入不会误触原行编辑，返回保留原筛选", async () => {
  const edit = vi.fn()
  mount("/ledger?tag=travel", <LedgerRow item={transaction} checked={false} onToggle={vi.fn()} onEdit={edit} />)
  fireEvent.keyDown(screen.getByRole("button", { name: "交易操作 编号 8" }), { key: "Enter" })
  expect((await screen.findAllByRole("menuitem")).map((e) => e.getAttribute("href"))).toEqual([
    "/tools/files?tx=8", "/tools/splits?tx=8", "/tools/sharing?tx=8", "/tools/history?tx=8",
  ])
  fireEvent.click(screen.getByRole("menuitem", { name: "报销与 AA 分摊" }))
  await screen.findByText("已打开 sharing")
  expect(edit).not.toHaveBeenCalled()
  expect(screen.getByTestId("path").textContent).toBe("/tools/sharing?tx=8")
  fireEvent.click(screen.getByRole("link", { name: "返回明细" }))
  expect(screen.getByTestId("path").textContent).toBe("/ledger?tag=travel")
})

it("归档、待同步、临时 ID 和不适用的交易类型不会生成无效直达链接", () => {
  const keys = (patch: Partial<Transaction>) => transactionTools({ ...transaction, ...patch }).map((tool) => tool.key)
  expect(keys({ id: -10 })).toEqual([])
  expect(keys({ _pending: true })).toEqual([])
  expect(keys({ type: "transfer" })).toEqual(["files", "history"])
  expect(keys({ category_id: null })).toContain("rules")
  expect(keys({ type: "income" })).toEqual(["files", "splits", "history"])
  expect(keys({ type: "income", refund_of_id: 7 })).toEqual(["files", "history"])
  expect(accountTools({ ...account, is_archived: true })).toEqual([])
  expect(accountTools({ ...account, type: "loan" }).map((tool) => tool.key)).toEqual(["bank"])
  expect(accountTools({ ...account, type: "bank" }).map((tool) => tool.path)).toEqual(["/tools/bank?account=5", "/tools/assets?account=5"])
})

it("信用卡账户和预算月份有独立上下文，返回时保留所选账户", async () => {
  mount("/accounts?account_id=1", <><AccountShortcuts account={account} /><ToolShortcuts items={["plans"]} month="2026-12" /></>)
  expect(screen.getByRole("link", { name: "预算与储蓄计划" }).getAttribute("href")).toBe("/tools/plans?month=2026-12")
  fireEvent.click(screen.getByRole("link", { name: "信用卡账单" }))
  await screen.findByText("已打开 cards")
  expect(screen.getByTestId("path").textContent).toBe("/tools/cards?account=5")
  fireEvent.click(screen.getByText("切换账户"))
  expect(screen.getByTestId("path").textContent).toBe("/tools/cards?account=7")
  expect(screen.getByText("已切换")).toBeTruthy()
  fireEvent.click(screen.getByRole("link", { name: "返回账户" }))
  expect(screen.getByTestId("path").textContent).toBe("/accounts?account_id=5")
})

it("按所选统计年份打开年报，预算提醒按需加载，搜索直达计划子页", async () => {
  mount("/analytics?month=2025-11", <><ToolShortcuts items={["yearly"]} month="2025-11" /><PlanNotice /></>)
  expect(screen.getByRole("link", { name: "年度报告" }).getAttribute("href")).toBe("/tools/yearly?year=2025")
  await screen.findByText("订阅提醒")
  cleanup()
  mount()
  const input = screen.getByRole("searchbox")
  for (const [q, tab] of [["订阅", "subscriptions"], ["储蓄目标", "goals"]]) {
    fireEvent.change(input, { target: { value: q } })
    expect(screen.getByRole("link", { name: "预算与储蓄计划" }).getAttribute("href")).toBe("/tools/plans?tab=" + tab)
  }
  fireEvent.change(input, { target: { value: "回收站" } })
  expect(screen.getByRole("link", { name: "交易历史与回收站" }).getAttribute("href")).toBe("/tools/history?tab=trash")
})

it.each([390, 1024])("宽度 %i 的更多菜单保留旧入口、记一笔和功能中心", async (width) => {
  viewport(width)
  const quick = mount("/", <Navigation dark={false} />)
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(nav.getByRole("link", { name: "明细" })).toBeTruthy()
  if (width < 768) {
    fireEvent.click(nav.getByRole("button", { name: "记一笔" }))
    expect(quick).toHaveBeenCalledTimes(1)
  }
  fireEvent.keyDown(nav.getByRole("button", { name: "更多" }), { key: "Enter" })
  expect(await screen.findByRole("menuitem", { name: "负债借贷" })).toBeTruthy()
  expect(!!screen.queryByRole("menuitem", { name: "统计" })).toBe(width < 768)
  fireEvent.click(screen.getByRole("menuitem", { name: "功能中心" }))
  expect(screen.getByRole("heading", { name: "功能中心" })).toBeTruthy()
})

it("侧栏可以跳转功能中心", () => {
  mount("/", <Navigation dark={false} />, true)
  expect(screen.getByRole("link", { name: "功能中心" }).getAttribute("href")).toBe("/tools")
})

it("命令搜索可以直接跳转 S3 备份，不抢占为金额快记", async () => {
  for (const key of ["accounts", "categories?type=expense", "categories?type=income"]) client.setQueryData([key], { items: [] })
  mount("/settings?tab=data", <CommandPalette open onOpenChange={vi.fn()} onQuickAdd={vi.fn()} dark={false} />)
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "s3" } })
  expect(screen.queryByText(/AI 识别记账/)).toBeNull()
  fireEvent.click(await screen.findByRole("option", { name: "远程备份" }))
  await screen.findByText("已打开 remote")
  expect(screen.getByRole("link", { name: "返回设置" }).getAttribute("href")).toBe("/settings?tab=data")
})

it("交易写入刷新拆分、智能查账和资产缓存，保留无关缓存", async () => {
  const affected = ["transactions/8/history", "splits", "insights/monthly", "assets/holdings", "accounts", "inventory/shopping", "rules/preview"]
  const untouched = ["status", "preferences", "devices", "inventory"]
  for (const key of [...affected, ...untouched]) client.setQueryData([key], {})
  await invalidateDomainQueries("transactions/8")
  for (const key of affected) expect(client.getQueryState([key])?.isInvalidated).toBe(true)
  for (const key of untouched) expect(client.getQueryState([key])?.isInvalidated).toBe(false)
})

it("订阅与预算变更会刷新月报和现金流", async () => {
  const affected = ["analytics/insights?month=2026-03", "analytics/cash-flow", "budgets/plans/subscriptions"]
  for (const key of affected) client.setQueryData([key], {})
  await invalidateDomainQueries("budgets")
  for (const key of affected) expect(client.getQueryState([key])?.isInvalidated).toBe(true)
})
