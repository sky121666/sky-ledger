// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults, today } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { FxTool, PortfolioTool } from "./index"
import { converted, scaled, units } from "./amounts"
import type { AssetBook } from "./api"

const usd = { id: 8, version: 3, currency: "USD", rate_on: "2020-03-01", source: "柜台", rate_e8: 725000000 }
const totals = { market_cents: 2500, cost_cents: 2510, fees_cents: 10, realized_cents: 0, unrealized_cents: -10 }
const initial: AssetBook = {
  account_id: 2, fx_version: 12, trade_version: 5, balances: {}, entries: [], events: [], totals,
  positions: { SKY: { ...totals, symbol: "SKY", quantity_micros: 2500000, price_cents: 1000, valued_on: "2020-03-02" } },
}
const field = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const openBuy = async () => { fireEvent.click(await screen.findByRole("button", { name: "记录交易" })); await screen.findByLabelText("标的代码或名称") }

function mount(opts: { portfolio?: boolean; account?: string; reject?: boolean; hidden?: boolean; noRate?: boolean } = {}) {
  const Tool = opts.portfolio ? PortfolioTool : FxTool
  const path = opts.portfolio ? "/tools/portfolio" : "/tools/fx"
  const account = opts.account ?? (opts.portfolio ? undefined : "2")
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = []
  const book = structuredClone(initial)
  const rates = opts.noRate ? [] : [usd]
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "GET") {
      const body = JSON.parse(String(init.body || "{}"))
      calls.push({ url, method: init.method!, body })
      if (opts.reject) return Response.json({ error: { message: "版本冲突，请刷新" } }, { status: 409 })
      if (url.endsWith("/assets/rates")) rates.push({ ...body, id: 9, version: 1 })
      if (url.endsWith("/assets/fx")) {
        book.entries.push({ ...usd, ...body, id: 13, amount_cents: 740, transaction_id: 82 })
        book.fx_version = 13
      }
      return Response.json({ id: 1 }, { status: 201 })
    }
    if (url.includes("/accounts?")) return Response.json({ items: [
      { id: 1, name: "储蓄卡", type: "bank", balance_cents: 90000 },
      { id: 2, name: "证券", type: "investment", balance_cents: 2500 },
    ] })
    if (url.endsWith("/assets/rates")) return Response.json({ items: rates, base_currency: "CNY" })
    if (url.endsWith("/categories")) return Response.json({ items: [] })
    if (url.endsWith("/assets?account_id=2")) return Response.json(book)
    throw Error("unexpected " + url)
  })
  vi.stubGlobal("fetch", fetcher)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  render(<QueryClientProvider client={client}><AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: !!opts.hidden }, update: vi.fn(), quick: vi.fn(), user: 1 }}>
    <MemoryRouter initialEntries={[account === undefined ? path : path + "?account=" + account]}><ConfirmProvider><Tool /></ConfirmProvider></MemoryRouter>
  </AppContext.Provider></QueryClientProvider>)
  return { calls, fetcher, book }
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("预选账户，按半分进位，只入账一次，写后展示锁定快照和历史入口", async () => {
  const { calls } = mount()
  await screen.findByLabelText("原币金额")
  expect(screen.getByLabelText("记账账户").textContent).toContain("证券")
  field("原币金额", "1.02")
  expect(screen.getByText("¥7.40")).toBeTruthy()
  field("备注", "咖啡")
  const form = screen.getByLabelText("原币金额").closest("form")!
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect((await screen.findByText("流水 #82")).getAttribute("href")).toBe("/tools/history?tx=82")
  expect(calls).toEqual([{ url: "/api/v1/assets/fx", method: "POST", body: {
    account_id: 2, version: 12, rate_id: 8, rate_version: 3, original_cents: 102, category_id: null,
    cash_account_id: null, kind: "expense", occurred_on: today(), remark: "咖啡",
  } }])
  expect(screen.getByText(/锁定汇率 7.25/)).toBeTruthy()
})

it("没有可用汇率时可直接添加八位小数汇率并用于记账", async () => {
  const { calls } = mount({ noRate: true })
  fireEvent.click(await screen.findByText("添加汇率"))
  field("原币代码", "jpy")
  field("来源", "现金买入")
  field("汇率", "0.04751234")
  click("保存汇率")
  fireEvent.click(await screen.findByText("用此汇率"))
  expect(calls[0].body).toEqual({ currency: "JPY", rate_e8: 4751234, source: "现金买入", rate_on: today(), version: 0 })
  expect(screen.getByLabelText("入账汇率").textContent).toContain("JPY")
})

it("组合账务按微份提交，版本冲突保留输入并阻止超卖", async () => {
  const { calls, fetcher } = mount({ portfolio: true, reject: true })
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
  const { calls } = mount({ portfolio: true, hidden: true })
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

it.each([false, true])("错误账户不静默切换或发起资产请求，持仓页 %s", async (portfolio) => {
  const { calls, fetcher } = mount({ portfolio, account: "77" })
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

it.each(["外币", "投资"])("%s保存后连接中断，刷新已入账的版本不得把原草稿当新交易重提", async (flow) => {
  const fx = flow === "外币"
  const { book, fetcher } = mount({ portfolio: !fx })
  if (fx) await screen.findByLabelText("原币金额")
  else await openBuy()
  if (fx) field("原币金额", "1.02")
  else {
    field("标的代码或名称", "ETF")
    field("每份价格（元）", "21.05")
    field("份额", "2")
  }
  const action = fx ? "记录支出" : "记录买入"
  const input = fx ? "原币金额" : "份额"
  fetcher.mockImplementationOnce(async () => {
    if (fx) book.fx_version++
    else book.trade_version++
    throw new TypeError("服务器已保存，但未收到响应")
  })
  click(action)
  expect((await screen.findByRole("alert")).textContent).toContain("网络中断")
  click("刷新资产")
  await waitFor(() => expect(client.getQueryData(["assets?account_id=2"])).toEqual(book))
  await waitFor(() => expect((screen.getByRole("button", { name: action }) as HTMLButtonElement).disabled).toBe(true))
  expect((screen.getByLabelText(input) as HTMLInputElement).value).toBe(fx ? "1.02" : "2")
  fireEvent.submit(screen.getByLabelText(input).closest("form")!)
  expect(fetcher.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1)
  if (!fx) expect(fetcher.mock.calls.some(([url]) => url.endsWith("/assets/rates"))).toBe(false)
  click("清空草稿")
  expect((screen.getByLabelText(input) as HTMLInputElement).value).toBe("")
})

it("录入后刷新汇率列表仍用原币种，同一汇率改版必须重新选择", async () => {
  const { calls } = mount()
  await screen.findByLabelText("原币金额")
  field("原币金额", "1.02")
  const eur = { ...usd, id: 11, currency: "EUR", rate_e8: 800000000 }
  function rates(items: typeof usd[]) {
    act(() => { client.setQueryData(["assets/rates"], { base_currency: "CNY", items }) })
  }
  rates([eur, usd])
  await waitFor(() => expect(screen.getByLabelText("入账汇率").textContent).toContain("USD"))
  expect(screen.getByText("¥7.40")).toBeTruthy()
  rates([eur, { ...usd, version: 4, rate_e8: 715000000 }])
  await screen.findByText(/汇率已更新/)
  expect((screen.getByRole("button", { name: "记录支出" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.submit(screen.getByLabelText("原币金额").closest("form")!)
  expect(calls).toHaveLength(0)
  expect((screen.getByLabelText("原币金额") as HTMLInputElement).value).toBe("1.02")
})

it.each(["购汇", "投资"])("%s结算账户顺序变化不替换草稿的账户，账户移除后必须重选", async (flow) => {
  const { calls } = mount({ portfolio: flow === "投资" })
  if (flow === "投资") await openBuy()
  else await screen.findByLabelText("原币金额")
  if (flow === "购汇") {
    click("购汇")
    field("原币金额", "1.02")
  } else {
    field("标的代码或名称", "ETF")
    field("每份价格（元）", "21.05")
    field("份额", "2")
  }
  const key = ["accounts?include_archived=false"]
  const items = client.getQueryData<{ items: { id: number, name: string }[] }>(key)!.items
  const other = { ...items[0], id: 21, name: "工资卡" }
  act(() => { client.setQueryData(key, { items: [other, ...items] }) })
  await waitFor(() => expect(screen.getByLabelText("结算账户").textContent).toContain("储蓄卡"))
  act(() => { client.setQueryData(key, { items: [other, items[1]] }) })
  await screen.findByText(/结算账户已不可用/)
  const button = screen.getByRole("button", { name: flow === "购汇" ? "记录购汇" : "记录买入" }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.submit(button.closest("form")!)
  expect(calls).toHaveLength(0)
})
