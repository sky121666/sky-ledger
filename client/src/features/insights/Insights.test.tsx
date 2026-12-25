// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults, monthISO } from "@/core"
import type { Monthly } from "./api"
import { AskTool, ReportTool } from "./index"

const period = {
  start_on: "2024-02-01", end_on: "2024-02-29", income_cents: 50000, expense_cents: 23000,
  balance_cents: 27000, tx_count: 7, refund_count: 1,
}
const tx = { id: 8, type: "expense" as const, amount_cents: 12345, occurred_on: "2024-02-10", remark: "外卖", account_name: "钱包", refund_of_id: null }
const monthly: Monthly = {
  current: period,
  previous: { ...period, start_on: "2024-01-01", end_on: "2024-01-31", expense_cents: 13000 },
  last_year: { ...period, start_on: "2023-02-01", end_on: "2023-02-28", expense_cents: 38000 },
  limit_cents: 20000, fixed_cents: 600, fixed_count: 1, alert_count: 1, sample_count: 7,
  alerts: [{ kind: "duplicate", transaction: tx, reference_id: 7, reference_cents: tx.amount_cents }],
  categories: [{ category_id: 3, name: "餐饮", expense_cents: 14000, previous_cents: 4000, change_cents: 10000, limit_cents: 12000 }],
}
const intent = { metric: "expense", start_on: "2024-02-01", end_on: "2024-02-29", keyword: "外卖" }

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function setup(Tool: typeof AskTool, hidden = false, search = "") {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/v1/analytics/insights?month=")) return Response.json(monthly)
    if (url.startsWith("/api/v1/analytics/yearly")) return Response.json({
      current: { year: "2024", income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 },
      previous: { year: "2023", income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 },
      months: [], expense_categories: { total_cents: 0, items: [] }, income_categories: { total_cents: 0, items: [] },
    })
    if (url === "/api/v1/ai/insight-intent") {
      const body = JSON.parse(String(init.body))
      if (body.question === "删除") return Response.json({ error: { message: "只支持查询收支" } }, { status: 400 })
      return Response.json({ source: body.use_ai ? "ai" : "local", intent })
    }
    if (url === "/api/v1/analytics/insights/query") return Response.json({ ...period, amount_cents: 12345,
      match: "keyword", items: [tx], tx_count: 1, refund_count: 0 })
    throw Error("未预期的地址 " + url)
  })
  vi.stubGlobal("fetch", fetch)
  render(<MemoryRouter initialEntries={["/" + search]}><QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <Tool />
    </AppContext.Provider>
  </QueryClientProvider></MemoryRouter>)
  return {
    requests: () => fetch.mock.calls.map(([url, init]) => [url, init.method, init.body && JSON.parse(String(init.body))]),
    posts: () => fetch.mock.calls.filter(([, init]) => init.method === "POST").map(([url, init]) => [url, JSON.parse(String(init.body))]),
  }
}

it("只加载当月月报，展示异常证据和预算差额", async () => {
  const { requests, posts } = setup(ReportTool)
  expect(await screen.findByText("疑似重复扣款")).toBeTruthy()
  expect(screen.getByText("对照流水 #7").getAttribute("href")).toBe("/tools/history?tx=7")
  expect(screen.getByText("+¥500.00").className).toContain("text-[var(--income)]")
  expect(screen.getByText("−¥230.00").className).toContain("text-[var(--danger)]")
  expect(screen.getByText(/超分类预算/).textContent).toContain("¥20.00")
  expect(screen.getByText(/环比 · 对比/)).toBeTruthy()
  expect(screen.getByText(/同比 · 对比/)).toBeTruthy()
  expect(requests().map(([path]) => path)).toEqual(["/api/v1/analytics/insights?month=" + monthISO()])
  expect(posts()).toEqual([])
})

it("月报使用链接月份，切换后只请求新月份", async () => {
  const { requests } = setup(ReportTool, false, "?month=2024-02")
  await screen.findByText("疑似重复扣款")
  fireEvent.click(screen.getByText("2024 / 02"))
  fireEvent.click(await screen.findByText("3 月"))
  await waitFor(() => expect(requests().map(([path]) => path)).toEqual([
    "/api/v1/analytics/insights?month=2024-02", "/api/v1/analytics/insights?month=2024-03",
  ]))
})

it("非法月份回退当月，隐藏月报和异常证据金额", async () => {
  const { requests } = setup(ReportTool, true, "?month=2024-13")
  await screen.findByText("疑似重复扣款")
  expect(requests()[0][0]).toBe("/api/v1/analytics/insights?month=" + monthISO())
  expect(document.body.textContent).not.toContain("¥")
  expect(document.body.textContent).toContain("••••")
})

it("问题仅进入解析端点，默认本地，每次外发均需重新开启", async () => {
  const { posts, requests } = setup(AskTool)
  expect(requests()).toEqual([])
  const question = "上个月外卖花了多少钱？"
  fireEvent.click(screen.getByRole("button", { name: question }))
  const submit = screen.getByRole("button", { name: "查账" })
  fireEvent.click(submit)
  expect(await screen.findByText(/本地解析 ·/)).toBeTruthy()
  expect(screen.getByText(/备注、标签或账户名「外卖」/)).toBeTruthy()
  expect(posts()).toEqual([
    ["/api/v1/ai/insight-intent", { question, use_ai: false }], ["/api/v1/analytics/insights/query", intent],
  ])
  const toggle = screen.getByRole("switch")
  fireEvent.click(toggle)
  expect(screen.getByText(/将问题原文发送/)).toBeTruthy()
  fireEvent.click(submit)
  expect(await screen.findByText(/AI 解析 ·/)).toBeTruthy()
  expect(toggle.getAttribute("aria-checked")).toBe("false")
  expect(posts()[2][1]).toEqual({ question, use_ai: true })
  fireEvent.click(submit)
  await waitFor(() => expect(posts()).toHaveLength(6))
  expect(posts()[4][1]).toEqual({ question, use_ai: false })
})

it("拒绝操作类问题时停止，隐藏查询金额", async () => {
  const { posts } = setup(AskTool, true)
  fireEvent.change(screen.getByLabelText("查账问题"), { target: { value: "删除" } })
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(posts()).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "上个月外卖花了多少钱？" }))
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  await screen.findByText(/本地解析 ·/)
  expect(document.body.textContent).not.toContain("¥")
  expect(document.body.textContent).toContain("••••")
})

it("财务报告打开年度报告页签时不额外请求月报接口", async () => {
  const { requests } = setup(ReportTool, false, "?tab=yearly&year=2024")
  const yearlyBtn = await screen.findByRole("button", { name: "年度报告" })
  expect(yearlyBtn.getAttribute("aria-pressed")).toBe("true")
  expect(requests().some(([path]) => String(path).startsWith("/api/v1/analytics/insights?month="))).toBe(false)
})
