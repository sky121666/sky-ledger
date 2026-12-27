// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults, today } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { FxTool, PortfolioTool } from "./index"
import type { AssetBook } from "./api"

const totals = { market_cents: 2500, cost_cents: 2510, fees_cents: 10, realized_cents: 0, unrealized_cents: -10 }
const book: AssetBook = {
  account_id: 2, fx_version: 1, trade_version: 5, balances: {}, entries: [], events: [], totals,
  positions: { SKY: { ...totals, symbol: "SKY", quantity_micros: 2500000, price_cents: 1000, valued_on: "2026-01-01" } },
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("快捷币种芯片与获取参考汇率自动填充并保留离线手动录入", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  let offline = false
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/accounts?")) return Response.json({ items: [{ id: 2, name: "证券", type: "investment", balance_cents: 2500 }] })
    if (url.endsWith("/assets/rates")) return Response.json({ items: [], base_currency: "CNY" })
    if (url.endsWith("/categories")) return Response.json({ items: [] })
    if (url.endsWith("/assets?account_id=2")) return Response.json(book)
    if (url.includes("/rates/live?base=CNY")) {
      if (offline) return Response.json({ error: { message: "暂时无法获取参考汇率，请检查网络或手动输入" } }, { status: 502 })
      return Response.json({ base_currency: "CNY", updated_at: "2026-12-27T00:00:00Z", rates: { USD: 725000000, HKD: 93000000, JPY: 4750000, EUR: 760000000, GBP: 910000000 } })
    }
    throw Error("unexpected " + url)
  }))

  render(<QueryClientProvider client={client}><AppContext.Provider value={{ prefs: defaults, update: vi.fn(), quick: vi.fn(), user: 1 }}>
    <MemoryRouter initialEntries={["/tools/fx?account=2"]}><ConfirmProvider><FxTool /></ConfirmProvider></MemoryRouter>
  </AppContext.Provider></QueryClientProvider>)

  fireEvent.click(await screen.findByText("添加汇率"))
  fireEvent.click(screen.getByRole("button", { name: "HKD" }))
  fireEvent.click(screen.getByRole("button", { name: "获取参考汇率" }))

  await waitFor(() => expect((screen.getByLabelText("汇率") as HTMLInputElement).value).toBe("0.93"))
  expect((screen.getByLabelText("原币代码") as HTMLInputElement).value).toBe("HKD")
  expect((screen.getByLabelText("来源") as HTMLInputElement).value).toBe("公开参考汇率")

  offline = true
  fireEvent.click(screen.getByRole("button", { name: "JPY" }))
  fireEvent.click(screen.getByRole("button", { name: "获取参考汇率" }))
  expect((await screen.findByRole("alert")).textContent).toContain("暂时无法获取参考汇率")
  fireEvent.change(screen.getByLabelText("汇率"), { target: { value: "0.048" } })
  expect((screen.getByLabelText("汇率") as HTMLInputElement).value).toBe("0.048")
})

it("持仓行内快速更新单价直接提交 price 事件", async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      calls.push({ url, body: JSON.parse(String(init.body)) })
      return Response.json({ id: 2 }, { status: 201 })
    }
    if (url.includes("/accounts?")) return Response.json({ items: [{ id: 2, name: "证券", type: "investment", balance_cents: 2500 }] })
    if (url.endsWith("/assets?account_id=2")) return Response.json(book)
    throw Error("unexpected " + url)
  }))

  render(<QueryClientProvider client={client}><AppContext.Provider value={{ prefs: defaults, update: vi.fn(), quick: vi.fn(), user: 1 }}>
    <MemoryRouter initialEntries={["/tools/portfolio?account=2"]}><ConfirmProvider><PortfolioTool /></ConfirmProvider></MemoryRouter>
  </AppContext.Provider></QueryClientProvider>)

  const input = await screen.findByLabelText("SKY 最新单价") as HTMLInputElement
  fireEvent.change(input, { target: { value: "12.5" } })
  fireEvent.click(screen.getByRole("button", { name: "保存 SKY 单价" }))

  await waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0]).toEqual({
    url: "/api/v1/assets/trades",
    body: {
      account_id: 2, version: 5, kind: "price", occurred_on: today(),
      symbol: "SKY", quantity_micros: 0, price_cents: 1250, fee_cents: 0, cash_account_id: null,
    },
  })
})
