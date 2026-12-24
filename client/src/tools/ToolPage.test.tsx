// @vitest-environment jsdom
import { mount, transaction } from "@/test/toolPage"
import { expect, it, vi } from "vitest"
import { cleanup, fireEvent, screen } from "@testing-library/react"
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

it("更多功能菜单按统计年份打开年报，返回时保留视图与月份", async () => {
  const source = "/analytics?month=2025-11&view=wealth"
  mount(source, <ToolOverflowMenu items={["yearly"]} month="2025-11" />)
  fireEvent.keyDown(screen.getByRole("button", { name: "更多功能" }), { key: "Enter" })
  const report = await screen.findByRole("menuitem", { name: "年度报告" })
  expect(report.getAttribute("href")).toBe("/tools/yearly?year=2025")
  fireEvent.click(report)
  await screen.findByText("已打开 yearly")
  expect(screen.getByTestId("path").textContent).toBe("/tools/yearly?year=2025")
  fireEvent.click(screen.getByRole("link", { name: "返回统计" }))
  expect(screen.getByTestId("path").textContent).toBe(source)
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

it("常用功能和三个场景各自按序展示，工具无重复", () => {
  const groups = ["常用功能", "账务核对与整理", "预算、分摊与分析", "资产、账本与安全"]
  expect(groups.map((name) => catalog.filter(({ group }) => group === name).map(({ key }) => key))).toEqual([
    ["cards", "bank", "insights"],
    ["shopping", "files", "rules", "history"],
    ["plans", "splits", "sharing", "yearly"],
    ["assets", "books", "devices", "remote"],
  ])
  mount()
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(tools.map(({ path }) => path))
})
