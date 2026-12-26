// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import type { Account } from "@/types/api"
import { AccountBalanceChart } from "./AccountBalanceChart"
import { AccountDetailPanel } from "./AccountDetailPanel"
import { AccountAdjustModal, AccountFormModal } from "./AccountModals"
import { AccountSidebarList } from "./AccountSidebarList"
import { AccountOverviewCanvas } from "./AccountOverviewCanvas"
import { Accounts } from "./Page"
import * as api from "./api"

const bank: Account = {
  id: 1, name: "工资卡", type: "bank", icon: "landmark", balance_cents: 8000, credit_limit_cents: 0,
  initial_balance_cents: 0, note: "", is_archived: false, sort_order: 0,
}
const credit: Account = { ...bank, id: 2, name: "旅行卡", type: "credit", balance_cents: 2000, credit_limit_cents: 10000 }
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")

function wrap(children: ReactNode, hidden = false, path = "/accounts") {
  return (
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, hide_amounts: hidden } }}>
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll)
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
})

const netWorth = { total_assets_cents: 8000, total_liabilities_cents: 2000, net_assets_cents: 6000 }
const accounts = [bank, credit]

it("一级列表不穿插余额流水，点行弹出二级详情，每行右侧更多菜单提供二级操作", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(bridge, "api").mockImplementation(async path => path.startsWith("accounts?")
    ? { items: accounts, net_worth: netWorth } : { items: [] })
  render(wrap(<Accounts />))
  await screen.findByRole("button", { name: /工资卡/ })
  expect(screen.queryByText("余额流水")).toBeNull()
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /净资产/ }))
  const overview = within(await screen.findByRole("dialog", { name: "资产构成与总览" }))
  fireEvent.click(within(overview.getByRole("region", { name: "资产构成" })).getByRole("button", { name: "工资卡" }))
  await screen.findByRole("dialog", { name: "工资卡" })
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("button", { name: /旅行卡/ }).textContent).toContain("−¥20.00")
  const menus = screen.getAllByRole("button", { name: "更多账户操作" })
  fireEvent.keyDown(menus[1], { key: "Enter" })
  expect(await screen.findByRole("menuitem", { name: "还款" })).toBeTruthy()
  expect(screen.getByRole("menuitem", { name: "信用卡账单" }).getAttribute("href")).toBe("/tools/cards?account=2")
})

it("账户深链直接打开指定信用卡的二级详情弹窗", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(bridge, "api").mockImplementation(async path => path.startsWith("accounts?")
    ? { items: accounts, net_worth: netWorth } : { items: [] })
  render(wrap(<Accounts />, false, "/accounts?account_id=2"))
  const dialog = await screen.findByRole("dialog", { name: "旅行卡" })
  expect(dialog.textContent).toContain("−¥20.00")
})

it("总览隐私模式遮蔽金额、负债率、分段和权重", () => {
  const view = render(wrap(<AccountOverviewCanvas accounts={accounts} netWorth={netWorth} onSelectAccount={vi.fn()} />, true))
  screen.getByText("负债率 ••")
  expect(view.container.textContent).not.toMatch(/%|¥/)
  expect(within(screen.getByRole("region", { name: "资产构成" })).queryAllByRole("button")).toHaveLength(0)
  expect(Array.from(view.container.querySelectorAll<HTMLElement>('[style*="width"]'), el => el.style.width)).toEqual(["0%", "0%"])
})

it("侧栏按资产与负债筛选，隐藏金额时清空额度条和负债率", () => {
  const toggle = vi.fn()
  const sidebar = <AccountSidebarList onOverview={vi.fn()} netWorth={netWorth}
    accounts={accounts} onSelectAccount={vi.fn()} includeArchived={false} onIncludeArchivedChange={toggle} />
  const view = render(wrap(sidebar))
  const archived = screen.getByRole("switch", { name: "包含归档账户" })
  fireEvent.click(archived)
  expect(toggle).toHaveBeenCalledWith(true)
  screen.getByText("负债率 25.0%")
  screen.getByText("资产账户")
  screen.getByText("信用与负债")
  fireEvent.click(screen.getByText("资产"))
  expect(screen.queryByText("旅行卡")).toBeNull()
  fireEvent.click(screen.getByText("负债"))
  expect(screen.queryByText("工资卡")).toBeNull()
  expect(screen.queryByText(/已用/)).toBeNull()
  const width = () => screen.getByRole("button", { name: /旅行卡/ }).querySelector<HTMLElement>('[style*="width"]')?.style.width
  expect(width()).toBe("20%")
  view.rerender(wrap(sidebar, true))
  expect(width()).toBe("0%")
  screen.getByText("负债率 ••")
})

it("同日取最大流水 ID，按日末余额绘制曲线并显示净变动", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 196))
  const items = [
    { id: 3, occurred_on: "2026-12-03", balance_after_cents: 8000 },
    { id: 2, occurred_on: "2026-12-01", balance_after_cents: 6500 },
    { id: 1, occurred_on: "2026-12-01", balance_after_cents: 1200 },
  ]
  const fetchLogs = vi.spyOn(bridge, "api").mockResolvedValue({ items })
  const view = render(wrap(<AccountBalanceChart account={bank} />))
  await screen.findByText("+¥15.00")
  await waitFor(() => expect(view.container.querySelector(".sky-chart-area-curve")).toBeTruthy())
  expect(fetchLogs).toHaveBeenCalledTimes(1)
  fetchLogs.mockResolvedValue({ items: items.slice(1) })
  view.rerender(wrap(<AccountBalanceChart account={credit} />))
  await screen.findByText("记入多日流水后展示余额走势")
  expect(view.container.querySelector(".sky-chart-area-curve")).toBeNull()
})

it("储蓄卡优先记账，信用卡欠款优先还款，走势与流水共用查询", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const fetchLogs = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const props = {
    onRepay: vi.fn(), onTransfer: vi.fn(), canTransfer: true,
    onEdit: vi.fn(), onAdjust: vi.fn(), onCreate: vi.fn(), onDeleted: vi.fn(),
  }
  const view = render(wrap(<AccountDetailPanel account={bank} {...props} />))
  await screen.findByText("暂无余额流水")
  expect(fetchLogs.mock.calls.filter(([url]) => String(url).includes("/logs"))).toHaveLength(1)
  const primary = () => view.container.querySelector<HTMLButtonElement>(".btn-primary-key")
  expect(primary()).toBeNull()
  fireEvent.click(screen.getByText("转账"))
  expect(props.onTransfer).toHaveBeenCalledWith(bank)
  expect(screen.getByRole("link", { name: "明细" }).getAttribute("href")).toBe("/ledger?account_id=1")
  expect(screen.queryByText("校准余额")).toBeNull()
  expect(screen.queryByText("导入账单")).toBeNull()
  const openMenu = () => fireEvent.keyDown(screen.getByRole("button", { name: "更多账户操作" }), { key: "Enter" })
  openMenu()
  expect(screen.getByRole("menuitem", { name: "导入账单" }).getAttribute("href")).toBe("/tools/bank?account=1")
  expect(screen.queryByRole("menuitem", { name: "外币与汇率" })).toBeNull()
  expect(screen.queryByRole("menuitem", { name: "投资持仓" })).toBeNull()
  fireEvent.click(screen.getByRole("menuitem", { name: "校准余额" }))
  expect(props.onAdjust).toHaveBeenCalledOnce()
  view.rerender(wrap(<AccountDetailPanel account={credit} {...props} />))
  await screen.findByRole("button", { name: "还款" })
  expect(primary()?.textContent).toBe("还款")
  fireEvent.click(primary()!)
  expect(props.onRepay).toHaveBeenCalledWith(credit)
  expect(screen.queryByText("转账")).toBeNull()
  expect(screen.queryByRole("link", { name: "信用卡账单" })).toBeNull()
  openMenu()
  expect(screen.getByRole("menuitem", { name: "信用卡账单" }).getAttribute("href")).toBe("/tools/cards?account=2")
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
  view.rerender(wrap(<AccountDetailPanel account={{ ...credit, is_archived: true }} {...props} />))
  openMenu()
  expect(screen.queryByRole("menuitem", { name: "信用卡账单" })).toBeNull()
})

it("新建账户仅信用类型显示额度，切回银行后按零提交", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  const create = vi.spyOn(api, "createAccount").mockResolvedValue(true)
  const view = render(wrap(<AccountFormModal onClose={vi.fn()} />))
  expect(screen.queryByText("信用额度")).toBeNull()
  const icon = screen.getByRole("button", { name: "账户图标" })
  expect(icon.textContent).toBe("")
  expect(icon.nextElementSibling).toBe(screen.getByLabelText("名称"))
  expect(screen.getByLabelText("初始余额").closest(".collapse-grid")).toBeNull()
  const more = screen.getByRole("button", { name: /更多选填/, expanded: false })
  const note = screen.getByPlaceholderText("可选")
  expect(note.closest("[inert]")).toBeTruthy()
  fireEvent.click(more)
  fireEvent.change(screen.getByRole("textbox", { name: "备注" }), { target: { value: "备用" } })
  fireEvent.click(more)
  expect(screen.getByDisplayValue("备用")).toBe(note)
  expect(more.textContent).toContain("含备注")
  async function choose(name: string) {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "账户类型" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name }))
  }
  await choose("信用")
  screen.getByText("信用额度")
  expect(screen.getByLabelText("信用额度").closest(".collapse-grid")).toBeNull()
  screen.getByLabelText("初始欠款")
  fireEvent.change(screen.getAllByPlaceholderText("0.00")[1], { target: { value: "500" } })
  await choose("银行")
  expect(screen.queryByText("信用额度")).toBeNull()
  fireEvent.change(screen.getByPlaceholderText("如：招行储蓄卡"), { target: { value: "工资卡" } })
  fireEvent.click(screen.getByText("保存"))
  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ credit_limit_cents: 0 }), expect.any(Function)))
  view.rerender(wrap(<AccountAdjustModal account={bank} onClose={vi.fn()} />))
  expect(screen.getByLabelText("实际余额").closest(".collapse-grid")).toBeNull()
  expect(screen.getByLabelText("校准业务日期").closest("[inert]")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /更多选填/, expanded: false }))
  expect(screen.getByLabelText("校准业务日期").closest("[inert]")).toBeNull()
})
