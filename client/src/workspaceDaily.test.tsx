// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider, TipProvider } from "./components/ui"
import { AppContext, client, defaults, monthISO, todayISO } from "./core"
import { closeNotificationCenter } from "./features/aiInbox"
import { Workspace } from "./features/workspace"
import { NotificationCenterDrawer } from "./NotificationCenterDrawer"
import * as bridge from "./platform/bridge"
import * as sync from "./platform/syncQueue"
import type { BudgetSummary, OutboxItem, Transaction, WidgetId } from "./types/api"

const month = monthISO()
const tx: Transaction = {
  id: 64, type: "expense", occurred_on: todayISO(), amount_cents: 8900, remark: "午餐", tags: [], account_id: 1,
  account_name: "招行", to_account_id: null, to_account_name: "", category_id: 3, category_name: "餐饮",
  category_icon: "tag", created_at: "2025-03-20T01:00:00Z", updated_at: "2025-03-20T02:00:00Z",
}
const budget: BudgetSummary = {
  status: "normal", monthly_limit_cents: 100000, spent_cents: 65432, remaining_cents: 34568,
  usage_percent: 65, month_progress_percent: 60, days_remaining: 8, daily_available_cents: 4321,
}
const payment = { hash: "tea", merchant: "茶馆", amount_cents: 680, source: "wechat", created_at: todayISO() }
const pending: OutboxItem = { op_id: "pending", action: "create", status: "pending", payload: tx, created_at: tx.created_at }
const conflict: OutboxItem = {
  ...pending, action: "update", transaction_id: tx.id, op_id: "conflicted", status: "conflict",
  message: "此笔已在其他设备上修改", server_transaction: { ...tx, amount_cents: 19200 },
}

function mount(opts: {
  hidden?: boolean; delayMonth?: Promise<void>; budget?: BudgetSummary
  widgets?: WidgetId[]; payments?: typeof payment[]; outbox?: OutboxItem[]; duplicate?: boolean; goal?: boolean
} = {}) {
  const bundle = {
    goals_preview: opts.goal ? [{ id: 1, name: "旅行", target_cents: 50000, saved_cents: 25000, due_on: "2027-01-01", completed: false }] : [],
    prev_month_expense_cents: 40000, active_days: 9, streak_days: 3,
    month_balance_cents: 65800, month_income_cents: 100000, month_expense_cents: 34200,
    tx_count: 7, savings_rate_bps: 6580, sparkline_7d: [],
    month, today_expense_cents: 1234, budget: opts.budget ?? budget, recent_transactions: [tx], updated_at: tx.updated_at,
  }
  client.setQueryData([`widgets/bundle?month=${month}`], bundle)
  let duplicate = opts.duplicate
  const api = vi.spyOn(bridge, "api").mockImplementation(async (path, method) => {
    if (path === "templates") return { items: [] }
    if (path === "transactions/65/resolve-duplicate" && method === "POST") {
      duplicate = false
      return { ok: true }
    }
    if (path === "transactions/duplicates") return {
      items: duplicate ? [{ transaction: { ...tx, id: 65 }, original: tx, reason: "同日 · 同额" }] : [],
    }
    if (path.startsWith("widgets/bundle?")) {
      const requested = path.split("=")[1]
      if (requested !== month) await opts.delayMonth
      return { ...bundle, month: requested }
    }
    if (path.startsWith("transactions?")) return { items: [tx] }
    throw Error(`未知请求 ${path}`)
  })
  const items = opts.outbox ?? []
  vi.spyOn(sync, "useSyncStatus").mockReturnValue({
    syncing: false, pendingCount: items.filter((item) => item.status === "pending").length,
    conflictCount: items.filter((item) => item.status !== "pending").length, offline: false, items,
  })
  const onConfirm = vi.fn(), onDismiss = vi.fn()
  const prefs = { ...defaults, hide_amounts: opts.hidden ?? false, bento_widgets: opts.widgets ?? [] }
  const view = render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 7, prefs, update: vi.fn(), quick: vi.fn() }}>
        <MemoryRouter>
          <ConfirmProvider><TipProvider>
            <Workspace payments={{ items: opts.payments ?? [], onConfirm, onDismiss }} />
            <NotificationCenterDrawer payments={{ items: opts.payments ?? [], onConfirm, onDismiss }} />
          </TipProvider></ConfirmProvider>
        </MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  return { ...view, api, onConfirm, onDismiss }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  closeNotificationCenter(); cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})
it("当天和月预算链接按日期下钻，按用户顺序展示卡片，普通待同步不算待办", async () => {
  const { container } = mount({ widgets: ["recent", "budget"], outbox: [pending] })
  const summary = within(screen.getByRole("region", { name: "今日概览" }))
  const day = summary.getByRole("link", { name: /今天花费/ })
  const card = screen.getByRole("heading", { name: "本月预算" }).closest("section")!
  const toggle = summary.getByRole("button", { name: "本月结余", pressed: false })
  expect(summary.getAllByRole("strong")[0].textContent).toBe("¥658.00")
  for (const label of ["7 笔", "收入"]) expect(summary.getByText(label)).toBeTruthy()
  for (const removed of ["已记 9 天", "连续 3 天", "储蓄率", "65.8%"]) expect(summary.queryByText(removed)).toBeNull()
  expect(summary.getByText("支出")).toBeTruthy()
  expect(summary.queryByText(/较上月/)).toBeNull()
  expect(summary.getByText("+¥1,000.00").className).toContain("text-[var(--income)]")
  expect(summary.getByText("−¥342.00").className).toContain("text-[var(--danger)]")
  fireEvent.click(toggle)
  expect(summary.getByRole("button", { name: "本月支出", pressed: true })).toBe(toggle)
  expect(summary.getAllByRole("strong")[0].textContent).toBe("−¥342.00")
  expect(summary.getByText("结余").querySelector("strong")?.textContent).toBe("¥658.00")
  expect(summary.queryByText("支出")).toBeNull()
  expect(summary.getByText("较上月 -14.5%")).toBeTruthy()
  expect(day.textContent).toContain("−¥12.34")
  expect(day.getAttribute("href")).toBe(`/ledger?start=${todayISO()}&end=${todayISO()}`)
  expect(card.textContent).toContain("剩余可用¥345.68")
  expect(within(card).getByRole("link", { name: "展开" }).getAttribute("href")).toBe(`/budgets?month=${month}`)
  expect(container.textContent?.match(/345\.68/g)).toHaveLength(1)
  expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual(["最近交易", "本月预算"])
  expect(screen.queryByText(/分类排行和提醒沿用/)).toBeNull()
  await waitFor(() => expect(client.getQueryState(["transactions/duplicates"])?.status).toBe("success"))
  expect(screen.queryByRole("region", { name: "待处理" })).toBeNull()
})
it.each([
  ["unset", 0, "尚未设置"], ["over", -1022, "已超支¥10.22"], ["normal", 0, "剩余可用¥0.00"],
] as const)("区分预算状态 %s", (status, remaining_cents, expected) => {
  const { container } = mount({ widgets: ["budget"], budget: { ...budget, status, remaining_cents } })
  const card = screen.getByRole("heading", { name: "本月预算" }).closest("section")!
  expect(card.textContent?.replace(/\s/g, "")).toContain(expected)
  expect(container.textContent?.split(expected.replace(/^(已超支|剩余可用)/, ""))).toHaveLength(2)
})
it("统一计数，点击紧凑入口在通知抽屉内处理支付通知、疑似重复和同步冲突", async () => {
  const resolve = vi.spyOn(sync, "resolveOutboxConflict").mockResolvedValue(undefined)
  const second = { ...payment, hash: "lunch", merchant: "餐馆" }
  const { api, onConfirm, onDismiss } = mount({ payments: [payment, second], duplicate: true, outbox: [pending, conflict] })
  const entry = await screen.findByRole("button", { name: "待处理提醒 4 项" })
  expect(screen.getAllByRole("region", { name: "待处理" })).toHaveLength(1)
  expect(screen.queryByRole("button", { name: "确认记账" })).toBeNull()
  fireEvent.click(entry)
  const drawer = await screen.findByRole("dialog", { name: "通知与提醒" })
  fireEvent.click(within(drawer).getAllByRole("button", { name: "确认记账" })[1])
  fireEvent.click(within(drawer).getAllByRole("button", { name: "忽略支付通知" })[0])
  expect(onConfirm).toHaveBeenCalledWith(second)
  expect(onDismiss).toHaveBeenCalledWith("tea")
  fireEvent.click(within(drawer).getByRole("button", { name: "保留两笔" }))
  expect(api).toHaveBeenCalledWith("transactions/65/resolve-duplicate", "POST", { action: "keep" })
  await waitFor(() => expect(within(drawer).queryByRole("region", { name: "疑似重复" })).toBeNull())
  expect(await screen.findByRole("button", { name: "待处理提醒 3 项", hidden: true })).toBeTruthy()
  fireEvent.click(within(drawer).getByRole("button", { name: "放弃本地修改" }))
  expect(resolve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "确认放弃" }))
  await waitFor(() => expect(resolve).toHaveBeenCalledWith(7, "conflicted", "discard", expect.any(Function)))
})
it("隐藏金额时遮盖今日、预算、重复项、冲突双方和支付商户", async () => {
  mount({ hidden: true, payments: [payment], duplicate: true, outbox: [conflict] })
  const entry = await screen.findByRole("button", { name: "待处理提醒 3 项" })
  const overview = screen.getByRole("region", { name: "今日概览" })
  for (const name of ["本月结余", "本月支出"]) {
    expect(within(overview).getAllByText("••••")).toHaveLength(4)
    expect(overview.textContent).not.toMatch(/¥|较上月|%|658\.00|342\.00|1,000\.00|12\.34/)
    fireEvent.click(within(overview).getByRole("button", { name }))
  }
  fireEvent.click(entry)
  const drawer = await screen.findByRole("dialog", { name: "通知与提醒" })
  expect(drawer.textContent).not.toMatch(/茶馆|6\.80|12\.34|345\.68|89\.00|192\.00|¥/)
})
it("切换到其他月份，查看最近交易并关闭后仍停在选择的月份", async () => {
  const { api } = mount({ widgets: ["recent"] })
  const [, current] = month.split("-")
  const target = current === "01" ? "02" : "01"
  const year = month.slice(0, 4)
  fireEvent.click(screen.getByRole("button", { name: `${year} 年 ${Number(current)} 月` }))
  fireEvent.click(await screen.findByRole("button", { name: `${Number(target)} 月` }))
  await waitFor(() => expect(screen.getByRole("link", { name: "展开" }).getAttribute("href")).toBe(`/ledger?month=${year}-${target}`))
  fireEvent.click(await screen.findByText("午餐"))
  expect(await screen.findByRole("dialog", { name: "交易详情" })).toBeTruthy()
  expect(api).toHaveBeenCalledWith(`transactions?month=${year}-${target}&page=1&page_size=30`)
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(`${year} 年 ${Number(target)} 月`)
  fireEvent.click(screen.getByRole("button", { name: "月结余" }))
  expect(screen.getByRole("button", { name: "月支出", pressed: true })).toBeTruthy()
  expect(screen.queryByText("连续 3 天")).toBeNull()
  expect(screen.queryByRole("link", { name: /今天花费/ })).toBeNull()
})
it("处理最后一项后整个入口消失", async () => {
  mount({ duplicate: true })
  fireEvent.click(await screen.findByRole("button", { name: "待处理提醒 1 项" }))
  fireEvent.click(await screen.findByRole("button", { name: "保留两笔" }))
  await waitFor(() => expect(screen.queryByRole("region", { name: "待处理" })).toBeNull())
})
it("切月时保留旧卡片但立即隐藏今日入口，响应后展示所选月份的剩余预算", async () => {
  let release!: () => void
  const delayMonth = new Promise<void>(resolve => { release = resolve })
  const { container } = mount({ widgets: ["budget"], delayMonth })
  const [year, current] = month.split("-")
  const target = current === "01" ? "02" : "01"
  fireEvent.click(screen.getByRole("button", { name: `${year} 年 ${Number(current)} 月` }))
  fireEvent.click(await screen.findByRole("button", { name: `${Number(target)} 月` }))
  expect(screen.queryByRole("link", { name: /今天花费/ })).toBeNull()
  expect(screen.getByText("总预算").closest("[inert]")).toBeTruthy()
  expect(screen.getByTitle("月进度 60%")).toBeTruthy()
  release()
  expect(await screen.findByText("剩余可用")).toBeTruthy()
  expect(container.textContent?.match(/345\.68/g)).toHaveLength(1)
  expect(screen.getByRole("link", { name: "展开" }).getAttribute("href")).toBe(`/budgets?month=${year}-${target}`)
})
it("零提醒保留配置的直达入口", () => {
  mount({ widgets: ["liabilities_due", "inventory_alerts"] })
  expect(screen.getByRole("link", { name: /待还 0 笔/ }).getAttribute("href")).toBe("/tools/installments")
  expect(screen.getByRole("link", { name: "暂无提醒" }).getAttribute("href")).toBe("/inventory")
})
it("目标空态直达计划，底部可打开布局", async () => {
  mount({ widgets: ["savings_goals"] })
  expect(screen.getByRole("link", { name: "添加储蓄目标" }).getAttribute("href")).toBe("/tools/goals")
  fireEvent.click(screen.getByRole("button", { name: "自定义首页模块" }))
  expect(await screen.findByRole("dialog", { name: "首页布局" })).toBeTruthy()
})
it.each([true, false])("储蓄目标截止日、金额与进度隐私 hidden=%s", hidden => {
  mount({ widgets: ["savings_goals"], goal: true, hidden })
  const card = screen.getByText("旅行").closest("li")!
  expect(card.textContent).toContain("截止 2027-01-01")
  expect(card.textContent).toContain(hidden ? "•••• / ••••" : "¥250.00 / ¥500.00")
  expect(within(card).queryByRole("progressbar")?.getAttribute("aria-valuenow")).toBe(hidden ? undefined : "50")
})
