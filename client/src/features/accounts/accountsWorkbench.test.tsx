// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import type { Account } from "@/types/api"
import { Accounts } from "./Page"

const bank: Account = {
  id: 1, name: "工资卡", type: "bank", icon: "landmark", balance_cents: 8000, credit_limit_cents: 0,
  initial_balance_cents: 0, note: "", is_archived: false, sort_order: 0,
}
const credit: Account = { ...bank, id: 2, name: "旅行卡", type: "credit", balance_cents: 2000, credit_limit_cents: 10000 }
const netWorth = { total_assets_cents: 8000, total_liabilities_cents: 2000, net_assets_cents: 6000 }
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function wrap(children: ReactNode, path = "/accounts") {
  return (
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults } }}>
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>
  )
}

function mockDesktop(matches: boolean) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 1024px)" ? matches : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("PC 桌面端释放 380px + 1fr 双栏工作台，默认总览，点账户原地切换详情并可返回总览", async () => {
  mockDesktop(true)
  vi.spyOn(bridge, "api").mockImplementation(async path => path.startsWith("accounts?")
    ? { items: [bank, credit], net_worth: netWorth } : { items: [] })
  const view = render(wrap(<Accounts />))

  const list = within(await screen.findByRole("group", { name: "账户列表" }))
  const bankBtn = list.getByRole("button", { name: /工资卡/ })
  expect(view.container.querySelector(".lg\\:grid-cols-\\[380px_minmax\\(0\\,1fr\\)\\]")).toBeTruthy()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("region", { name: "资产构成" })).toBeTruthy()
  const sidebar = within(screen.getByRole("complementary"))
  expect(sidebar.getByRole("button", { name: /资产总览/ }).getAttribute("aria-current")).toBe("page")
  expect(sidebar.queryByText("净资产")).toBeNull()
  expect(sidebar.queryByText(/负债率/)).toBeNull()

  const creditBtn = list.getByRole("button", { name: /旅行卡/ })
  fireEvent.click(creditBtn)
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(creditBtn.getAttribute("aria-current")).toBe("page")
  expect(bankBtn.getAttribute("aria-current")).toBeNull()
  await screen.findByText("余额流水")
  expect(screen.queryByRole("button", { name: /返回总览/ })).toBeNull()

  fireEvent.click(sidebar.getByRole("button", { name: /资产总览/ }))
  expect(creditBtn.getAttribute("aria-current")).toBeNull()
  expect(screen.getByRole("region", { name: "资产构成" })).toBeTruthy()
})

it("PC 桌面端账户深链直接展示右侧详情，点击资产总览切回总览", async () => {
  mockDesktop(true)
  vi.spyOn(bridge, "api").mockImplementation(async path => path.startsWith("accounts?")
    ? { items: [bank, credit], net_worth: netWorth } : { items: [] })
  render(wrap(<Accounts />, "/accounts?account_id=2"))

  await screen.findByText("余额流水")
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByRole("button", { name: /旅行卡/ }).getAttribute("aria-current")).toBe("page")

  fireEvent.click(screen.getByRole("button", { name: /资产总览/ }))
  expect(screen.getByRole("region", { name: "资产构成" })).toBeTruthy()
})

it("平板提供 2 列卡片网格样式且移动端顶部净资产卡显示清晰的总览提示", async () => {
  mockDesktop(false)
  vi.spyOn(bridge, "api").mockImplementation(async path => path.startsWith("accounts?")
    ? { items: [bank, credit], net_worth: netWorth } : { items: [] })
  const view = render(wrap(<Accounts />))

  await screen.findByRole("button", { name: /工资卡/ })
  expect(view.container.querySelector(".md\\:grid.md\\:grid-cols-2")).toBeTruthy()
  const netWorthBtn = screen.getByRole("button", { name: /净资产/ })
  expect(netWorthBtn.textContent).toContain("总览")
})
