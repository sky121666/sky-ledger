// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults, today } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { PortfolioTool } from "./index"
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
