// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, client, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import { Budgets } from "./Page"
import { Inventory } from "@/features/inventory"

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
