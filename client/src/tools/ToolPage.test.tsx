// @vitest-environment jsdom
import { mount, transaction } from "@/test/toolPage"
import { expect, it, vi } from "vitest"
import { fireEvent, screen, within } from "@testing-library/react"
import type { Account, Transaction } from "@/types/api"
import { PlanNotice } from "./ToolContent"
import { AccountShortcuts, ToolOverflowMenu, ToolShortcuts } from "./Shortcuts"
import { catalog, tools } from "./catalog"
import { accountTools, readOrigin, toolOrigin, transactionTools } from "./context"

const account: Account = {
  id: 5, type: "credit", name: "测试卡", note: "", icon: "card", sort_order: 0,
  initial_balance_cents: 0, balance_cents: 0, credit_limit_cents: 50000, is_archived: false,
}

it("只显示可用模块，支持多词、大小写和单结果回车直达，浏览列表不会预加载业务", async () => {
  mount()
  const catalogEl = document.querySelector("[data-tool-catalog]") as HTMLElement
  expect(within(catalogEl).getAllByRole("link")).toHaveLength(9)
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
  mount("/tools/history?account=9007199254740992&tx=0&tx=5&view=recent")
  expect(screen.queryByText("已打开 history")).toBeNull()
  fireEvent.click(screen.getByRole("link", { name: "重新选择" }))
  await screen.findByText("已打开 history")
  expect(screen.getByTestId("path").textContent).toBe("/tools/history?view=recent")
})

it("归档、待同步、临时 ID 和不适用的交易类型不会生成无效直达链接", () => {
  const keys = (patch: Partial<Transaction>) => transactionTools({ ...transaction, ...patch }).map((tool) => tool.key)
  expect(keys({ id: -10 })).toEqual([])
  expect(keys({ _pending: true })).toEqual([])
  expect(keys({ type: "transfer" })).toEqual(["history"])
  expect(keys({ category_id: null })).toContain("rules")
  expect(keys({ type: "income" })).toEqual(["splits", "history"])
  expect(keys({ type: "income", refund_of_id: 7 })).toEqual(["history"])
  expect(accountTools({ ...account, is_archived: true })).toEqual([])
  expect(accountTools({ ...account, type: "loan" })).toEqual([])
  expect(accountTools({ ...account, type: "wallet" })).toEqual([])
  expect(accountTools({ ...account, type: "cash" })).toEqual([])
  expect(accountTools({ ...account, type: "bank" }).map((tool) => tool.path)).toEqual(["/tools/bank?account=5"])
  expect(accountTools({ ...account, type: "investment" }).map((tool) => tool.path)).toEqual(["/tools/portfolio?account=5"])
  expect(accountTools(account).map((tool) => tool.key)).toEqual(["cards"])
})

it("信用卡账户有独立上下文，返回时保留所选账户", async () => {
  mount("/accounts?account_id=1", <><AccountShortcuts account={account} /><ToolShortcuts items={["ask"]} /></>)
  expect(screen.getByRole("link", { name: "智能查账" }).getAttribute("href")).toBe("/tools/ask")
  fireEvent.click(screen.getByRole("link", { name: "信用卡账单" }))
  await screen.findByText("已打开 cards")
  expect(screen.getByTestId("path").textContent).toBe("/tools/cards?account=5")
  fireEvent.click(screen.getByText("切换账户"))
  expect(screen.getByTestId("path").textContent).toBe("/tools/cards?account=7")
  expect(screen.getByText("已切换")).toBeTruthy()
  fireEvent.click(screen.getByRole("link", { name: "返回账户" }))
  expect(screen.getByTestId("path").textContent).toBe("/accounts?account_id=5")
})

it("更多功能菜单打开智能查账，返回时保留视图与月份", async () => {
  const source = "/analytics?month=2025-11&view=tags"
  mount(source, <ToolOverflowMenu items={["ask"]} />)
  fireEvent.keyDown(screen.getByRole("button", { name: "更多功能" }), { key: "Enter" })
  const ask = await screen.findByRole("menuitem", { name: "智能查账" })
  expect(ask.getAttribute("href")).toBe("/tools/ask")
  fireEvent.click(ask)
  await screen.findByText("已打开 ask")
  expect(screen.getByTestId("path").textContent).toBe("/tools/ask")
  fireEvent.click(screen.getByRole("link", { name: "返回统计" }))
  expect(screen.getByTestId("path").textContent).toBe(source)
})

it("预算提醒按需加载", async () => {
  mount("/analytics?month=2025-11", <><ToolShortcuts items={["ask"]} /><PlanNotice /></>)
  expect(screen.getByRole("link", { name: "智能查账" }).getAttribute("href")).toBe("/tools/ask")
  await screen.findByText("订阅提醒")
})

it.each([
  ["订阅", "/tools/recurring?tab=subscriptions", "recurring"],
  ["储蓄目标", "/tools/goals", "goals"],
  ["回收站", "/tools/history?tab=trash", "history"],
  ["FX", "/tools/portfolio", "portfolio"],
  ["汇率", "/tools/portfolio", "portfolio"],
])("搜索%s后回车直达 %s", async (query, target, key) => {
  mount()
  const input = screen.getByRole("searchbox")
  fireEvent.change(input, { target: { value: query } })
  expect(screen.getByRole("link").getAttribute("href")).toBe(target)
  fireEvent.keyDown(input, { key: "Enter" })
  await screen.findByText("已打开 " + key)
  expect(screen.getByTestId("path").textContent).toBe(target)
})

it.each([
  ["plans", "goals"],
  ["plans?tab=subscriptions", "recurring?tab=subscriptions"],
  ["subscriptions", "recurring?tab=subscriptions"],
  ["trash", "history?tab=trash"],
  ["assets?account=5", "portfolio?account=5"],
  ["assets?view=portfolio&account=5", "portfolio?account=5"],
  ["fx", "portfolio"],
  ["fx?account=5", "portfolio?account=5"],
])("旧地址 /tools/%s 重定向并打开 %s", async (from, to) => {
  mount("/tools/" + from)
  await screen.findByText("已打开 " + to.split("?")[0])
  expect(screen.getByTestId("path").textContent).toBe("/tools/" + to)
})

it("旧工具 /tools/files 重定向到明细页", () => {
  mount("/tools/files?tx=8")
  expect(screen.getByTestId("path").textContent).toBe("/ledger")
})

it.each([
  ["cashflow?month=2026-03", "/analytics?month=2026-03"],
  ["yearly?year=2025", "/analytics?period=year"],
  ["liabilities", "/liabilities"],
  ["installments?intent=plan", "/liabilities?intent=plan"],
  ["lendings?intent=lending", "/liabilities?intent=lending&tab=lendings"],
  ["calendar?month=2026-03&period=year", "/ledger?month=2026-03"],
  ["networth", "/accounts?overview=1"],
  ["tags", "/analytics?view=tags"],
  ["tags?month=2026-13&period=week", "/analytics?view=tags"],
])("旧工具 /tools/%s 正确重定向", (from, to) => {
  mount("/tools/" + from)
  expect(screen.getByTestId("path").textContent).toBe(to)
})

it("六组功能按目录顺序展示，工具无重复", () => {
  const groups = ["查账报表", "快捷记账", "借贷往来", "资产储蓄", "账目整理", "账本安全"]
  expect([...new Set(catalog.map(({ group }) => group))]).toEqual(groups)
  expect(groups.map((name) => catalog.filter(({ group }) => group === name).map(({ key }) => key))).toEqual([
    ["ask", "bank"],
    ["templates", "recurring", "shopping", "webhooks"],
    ["cards", "liabilities", "sharing"],
    ["goals", "portfolio"],
    ["catalog", "rules", "splits", "history"],
    ["books", "devices", "remote", "notifications"],
  ])
  mount()
  const catalogEl = document.querySelector("[data-tool-catalog]") as HTMLElement
  const hubHidden = new Set(["liabilities", "splits", "shopping", "books", "devices", "remote", "notifications", "rules"])
  expect(within(catalogEl).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
    tools.filter(({ key }) => !hubHidden.has(key)).map(({ path }) => path),
  )
  const pinnedLinks = within(screen.getByRole("region", { name: "常用功能" })).getAllByRole("link")
  expect(pinnedLinks.map((link) => link.getAttribute("href"))).toEqual(["/tools/ask", "/tools/cards", "/tools/bank"])
})

it("磁贴悬停预加载且二次进入同一工具 0ms 同步渲染不重新加载", async () => {
  const load = vi.mocked(tools.find(({ key }) => key === "bank")!.load)
  mount()
  const catalogEl = document.querySelector("[data-tool-catalog]") as HTMLElement
  const bankLink = within(catalogEl).getByRole("link", { name: "导入账单" })
  fireEvent.pointerEnter(bankLink)
  expect(load).toHaveBeenCalledTimes(1)
  await new Promise((resolve) => setTimeout(resolve, 0))
  fireEvent.click(bankLink)
  expect(screen.getByText("已打开 bank")).toBeTruthy()
  expect(screen.queryByRole("status", { name: "正在加载导入账单" })).toBeNull()
  fireEvent.click(screen.getByRole("link", { name: "功能中心" }))
  await screen.findByRole("heading", { name: "功能中心" })
  fireEvent.click(within(document.querySelector("[data-tool-catalog]") as HTMLElement).getByRole("link", { name: "导入账单" }))
  expect(screen.getByText("已打开 bank")).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(1)
})
