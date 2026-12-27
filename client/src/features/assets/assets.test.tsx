// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults, today } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { PortfolioTool } from "./index"
import { converted, scaled, units } from "./amounts"
import type { AssetBook } from "./api"

const totals = { market_cents: 2500, cost_cents: 2510, fees_cents: 10, realized_cents: 0, unrealized_cents: -10 }
const initial: AssetBook = {
  account_id: 2, fx_version: 12, trade_version: 5, balances: {}, entries: [], events: [], totals,
  positions: { SKY: { ...totals, symbol: "SKY", quantity_micros: 2500000, price_cents: 1000, valued_on: "2020-03-02" } },
}
const field = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const openBuy = async () => { fireEvent.click(await screen.findByRole("button", { name: "记录交易" })); await screen.findByLabelText("标的代码或名称") }

function mount(opts: { account?: string; reject?: boolean; hidden?: boolean } = {}) {
  const path = "/tools/portfolio"
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = []
  const book = structuredClone(initial)
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "GET") {
      const body = JSON.parse(String(init.body || "{}"))
      calls.push({ url, method: init.method!, body })
      if (opts.reject) return Response.json({ error: { message: "版本冲突，请刷新" } }, { status: 409 })
      return Response.json({ id: 1 }, { status: 201 })
    }
    if (url.includes("/accounts?")) return Response.json({ items: [
      { id: 1, name: "储蓄卡", type: "bank", balance_cents: 90000 },
      { id: 2, name: "证券", type: "investment", balance_cents: 2500 },
    ] })
    if (url.endsWith("/assets?account_id=2")) return Response.json(book)
    throw Error("unexpected " + url)
  })
  vi.stubGlobal("fetch", fetcher)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  render(<QueryClientProvider client={client}><AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: !!opts.hidden }, update: vi.fn(), quick: vi.fn(), user: 1 }}>
    <MemoryRouter initialEntries={[opts.account === undefined ? path : path + "?account=" + opts.account]}><ConfirmProvider><PortfolioTool /></ConfirmProvider></MemoryRouter>
  </AppContext.Provider></QueryClientProvider>)
  return { calls, fetcher, book }
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("组合账务按微份提交，版本冲突保留输入并阻止超卖", async () => {
  const { calls, fetcher } = mount({ reject: true })
  expect(await screen.findByText(/估值日 2020-03-02/)).toBeTruthy()
  expect(screen.queryByLabelText("标的代码或名称")).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.endsWith("/assets/rates"))).toBe(false)
  fireEvent.click(screen.getAllByRole("button", { name: "卖出" })[0])
  field("每份价格（元）", "12.03")
  field("份额", "2.500001")
  expect(screen.getByText("卖出超过持仓")).toBeTruthy()
  expect((screen.getByRole("button", { name: "记录卖出" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText(/份额/), { target: { value: "1.123456" } })
  field("费用（元）", "0.15")
  click("记录卖出")
  expect((await screen.findByRole("alert")).textContent).toContain("版本冲突")
  expect((screen.getByLabelText("份额") as HTMLInputElement).value).toBe("1.123456")
  expect(calls[0]).toEqual({ url: "/api/v1/assets/trades", method: "POST", body: {
    kind: "sell", symbol: "SKY", account_id: 2, cash_account_id: 1, version: 5,
    quantity_micros: 1123456, price_cents: 1203, fee_cents: 15, occurred_on: today(),
  } })
})

it("隐藏持仓份额与金额，更新价格不提交结算账户并关闭弹层", async () => {
  const { calls } = mount({ hidden: true })
  await screen.findByRole("button", { name: "记录交易" })
  expect(screen.queryByLabelText("标的代码或名称")).toBeNull()
  expect(document.body.textContent).not.toContain("2.5 份")
  expect(document.body.textContent).not.toContain("¥")
  fireEvent.click(screen.getAllByRole("button", { name: "更新价格" })[0])
  field("每份价格（元）", "15")
  click("保存价格")
  await waitFor(() => expect(calls.length).toBe(1))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(calls[0].body).toMatchObject({ kind: "price", price_cents: 1500, cash_account_id: null, fee_cents: 0, quantity_micros: 0 })
})

it("错误账户不静默切换或发起资产请求", async () => {
  const { calls, fetcher } = mount({ account: "77" })
  await screen.findByText("该账户不存在或已归档")
  expect(fetcher.mock.calls.some(([url]) => url.includes("account_id="))).toBe(false)
  expect(calls).toHaveLength(0)
})

it("高精度整数与超界输入的换算预览", () => {
  expect(converted(9007199254740991, 100000000, 100000000n)).toBe(9007199254740991)
  expect(converted(9007199254740991, 100000001, 100000000n)).toBeUndefined()
  expect(units("1.000000001", 8)).toBeUndefined()
  expect(units("1e3", 2)).toBeUndefined()
  expect(scaled(1)).toBe("0.00000001")
})

it("投资保存后连接中断，刷新已入账的版本不得把原草稿当新交易重提", async () => {
  const { book, fetcher } = mount()
  await openBuy()
  field("标的代码或名称", "ETF")
  field("每份价格（元）", "21.05")
  field("份额", "2")
  fetcher.mockImplementationOnce(async () => {
    book.trade_version++
    throw new TypeError("服务器已保存，但未收到响应")
  })
  click("记录买入")
  expect((await screen.findByRole("alert")).textContent).toContain("网络中断")
  click("刷新资产")
  await waitFor(() => expect(client.getQueryData(["assets?account_id=2"])).toEqual(book))
  await waitFor(() => expect((screen.getByRole("button", { name: "记录买入" }) as HTMLButtonElement).disabled).toBe(true))
  expect((screen.getByLabelText("份额") as HTMLInputElement).value).toBe("2")
  fireEvent.submit(screen.getByLabelText("份额").closest("form")!)
  expect(fetcher.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1)
  expect(fetcher.mock.calls.some(([url]) => url.endsWith("/assets/rates"))).toBe(false)
  click("清空草稿")
  expect((screen.getByLabelText("份额") as HTMLInputElement).value).toBe("")
})

it("投资结算账户顺序变化不替换草稿的账户，账户移除后必须重选", async () => {
  const { calls } = mount()
  await openBuy()
  field("标的代码或名称", "ETF")
  field("每份价格（元）", "21.05")
  field("份额", "2")
  const key = ["accounts?include_archived=false"]
  const items = client.getQueryData<{ items: { id: number, name: string }[] }>(key)!.items
  const other = { ...items[0], id: 21, name: "工资卡" }
  act(() => { client.setQueryData(key, { items: [other, ...items] }) })
  await waitFor(() => expect(screen.getByLabelText("结算账户").textContent).toContain("储蓄卡"))
  act(() => { client.setQueryData(key, { items: [other, items[1]] }) })
  await screen.findByText(/结算账户已不可用/)
  const button = screen.getByRole("button", { name: "记录买入" }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.submit(button.closest("form")!)
  expect(calls).toHaveLength(0)
})
