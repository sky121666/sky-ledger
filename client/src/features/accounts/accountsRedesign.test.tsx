// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import type { Account } from "@/types/api"
import { AccountBalanceChart } from "./AccountBalanceChart"
import { AccountDetailPanel } from "./AccountDetailPanel"
import { AccountFormModal } from "./AccountModals"
import { AccountWall } from "./AccountWall"
import { NetWorthBanner } from "./NetWorthBanner"
import * as api from "./api"

const bank: Account = {
  id: 1, name: "工资卡", type: "bank", icon: "landmark", balance_cents: 8000, credit_limit_cents: 0,
  initial_balance_cents: 0, note: "", is_archived: false, sort_order: 0,
}
const credit: Account = { ...bank, id: 2, name: "旅行卡", type: "credit", balance_cents: 2000, credit_limit_cents: 10000 }
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")

function wrap(children: ReactNode, hidden = false) {
  return (
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, hide_amounts: hidden } }}>
        <MemoryRouter>{children}</MemoryRouter>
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

it("净资产分段和图例可选择账户，隐私模式遮蔽负债率和占比", () => {
  const select = vi.fn()
  const netWorth = { total_assets_cents: 8000, total_liabilities_cents: 2000, net_assets_cents: 6000 }
  const banner = <NetWorthBanner netWorth={netWorth} accounts={[bank, credit]} activeAccountId={1} onSelectAccount={select} />
  const view = render(wrap(banner))
  screen.getByText("负债率 25.0%")
  const buttons = screen.getAllByRole("button", { name: /工资卡/, pressed: true })
  expect(buttons).toHaveLength(2)
  buttons.forEach(button => fireEvent.click(button))
  expect(select.mock.calls).toEqual([[1], [1]])
  view.rerender(wrap(banner, true))
  screen.getByText("负债率 ••")
  expect(view.container.textContent).not.toMatch(/%|¥/)
})

it("钱包按资产与负债筛选，隐藏金额时清空额度条", () => {
  const wall = <AccountWall accounts={[bank, credit]} onSelectAccount={vi.fn()} includeArchived={false} onIncludeArchivedChange={vi.fn()} />
  const view = render(wrap(wall))
  screen.getByText("资产账户")
  screen.getByText("信用与负债")
  fireEvent.click(screen.getByText("资产"))
  expect(screen.queryByText("旅行卡")).toBeNull()
  fireEvent.click(screen.getByText("负债"))
  expect(screen.queryByText("工资卡")).toBeNull()
  screen.getByText("已用 20%")
  const width = () => screen.getByRole("button", { name: /旅行卡/ }).querySelector<HTMLElement>('[style*="width"]')?.style.width
  expect(width()).toBe("20%")
  view.rerender(wrap(wall, true))
  expect(width()).toBe("0%")
  screen.getByText("已用 ••")
})

it("同日取最大流水 ID，按日末余额绘制曲线并显示净变动", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 156))
  const items = [
    { id: 3, occurred_on: "2026-12-03", balance_after_cents: 8000 },
    { id: 2, occurred_on: "2026-12-01", balance_after_cents: 6500 },
    { id: 1, occurred_on: "2026-12-01", balance_after_cents: 1200 },
  ]
  const fetchLogs = vi.spyOn(bridge, "api").mockResolvedValue({ items })
  const view = render(wrap(<AccountBalanceChart account={bank} />))
  await screen.findByText("+¥15.00")
  await waitFor(() => expect(view.container.querySelector(".recharts-area-curve")).toBeTruthy())
  expect(fetchLogs).toHaveBeenCalledTimes(1)
  fetchLogs.mockResolvedValue({ items: items.slice(1) })
  view.rerender(wrap(<AccountBalanceChart account={credit} />))
  await screen.findByText("记入多日流水后展示余额走势")
  expect(view.container.querySelector(".recharts-area-curve")).toBeNull()
})

it("储蓄卡优先记账，信用卡欠款优先还款，走势与流水共用查询", async () => {
  const fetchLogs = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const props = {
    onQuick: vi.fn(), onRepay: vi.fn(), onTransfer: vi.fn(), canTransfer: true,
    onEdit: vi.fn(), onAdjust: vi.fn(), onCreate: vi.fn(), onDeleted: vi.fn(),
  }
  const view = render(wrap(<AccountDetailPanel account={bank} {...props} />))
  await screen.findByText("暂无余额流水")
  expect(fetchLogs).toHaveBeenCalledTimes(1)
  const primary = () => view.container.querySelector<HTMLButtonElement>(".btn-primary-key")!
  expect(primary().textContent).toBe("记一笔")
  fireEvent.click(primary())
  expect(props.onQuick).toHaveBeenCalledWith(bank)
  fireEvent.click(screen.getByText("转账"))
  expect(props.onTransfer).toHaveBeenCalledWith(bank)
  view.rerender(wrap(<AccountDetailPanel account={credit} {...props} />))
  expect(primary().textContent).toBe("去还款")
  fireEvent.click(primary())
  expect(props.onRepay).toHaveBeenCalledWith(credit)
  expect(screen.queryByText("转账")).toBeNull()
})

it("新建账户仅信用类型显示额度，切回银行后按零提交", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  const create = vi.spyOn(api, "createAccount").mockResolvedValue(true)
  render(wrap(<AccountFormModal onClose={vi.fn()} />))
  expect(screen.queryByText("信用额度")).toBeNull()
  async function choose(name: string) {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "账户类型" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name }))
  }
  await choose("信用")
  screen.getByText("信用额度")
  fireEvent.change(screen.getAllByPlaceholderText("0.00")[1], { target: { value: "500" } })
  await choose("银行")
  expect(screen.queryByText("信用额度")).toBeNull()
  fireEvent.change(screen.getByPlaceholderText("如：招行储蓄卡"), { target: { value: "工资卡" } })
  fireEvent.click(screen.getByText("保存"))
  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ credit_limit_cents: 0 }), expect.any(Function)))
})
