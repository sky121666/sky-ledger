// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults } from "@/core"
import { AskTool } from "./index"

const period = {
  start_on: "2024-02-01", end_on: "2024-02-29", income_cents: 50000, expense_cents: 23000,
  balance_cents: 27000, tx_count: 7, refund_count: 1,
}
const tx = { id: 8, type: "expense" as const, amount_cents: 12345, occurred_on: "2024-02-10", remark: "外卖", account_name: "钱包", refund_of_id: null }
const intent = { metric: "expense", start_on: "2024-02-01", end_on: "2024-02-29", keyword: "外卖" }

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function setup(hidden = false) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/v1/ai/insight-intent") {
      const body = JSON.parse(String(init.body))
      if (body.question === "删除") return Response.json({ error: { message: "只支持查询收支" } }, { status: 400 })
      return Response.json({ source: body.use_ai ? "ai" : "local", intent })
    }
    if (url === "/api/v1/analytics/insights/query") return Response.json({
      ...period, amount_cents: 12345, match: "keyword", items: [tx], tx_count: 1, refund_count: 0,
    })
    throw Error("未预期的地址 " + url)
  })
  vi.stubGlobal("fetch", fetch)
  render(<MemoryRouter initialEntries={["/"]}><QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <AskTool />
    </AppContext.Provider>
  </QueryClientProvider></MemoryRouter>)
  return {
    requests: () => fetch.mock.calls.map(([url, init]) => [url, init.method, init.body && JSON.parse(String(init.body))]),
    posts: () => fetch.mock.calls.filter(([, init]) => init.method === "POST").map(([url, init]) => [url, JSON.parse(String(init.body))]),
  }
}

it("问题默认走 AI 解析且示例一点即查，可手动切回本地", async () => {
  const { posts, requests } = setup()
  expect(requests()).toEqual([])
  const question = "上个月外卖花了多少钱？"
  fireEvent.click(screen.getByRole("button", { name: question }))
  expect(await screen.findByText(/AI 解析 ·/)).toBeTruthy()
  expect(screen.getByText(/备注、标签或账户名「外卖」/)).toBeTruthy()
  expect(posts()).toEqual([
    ["/api/v1/ai/insight-intent", { question, use_ai: true }], ["/api/v1/analytics/insights/query", intent],
  ])
  const toggle = screen.getByRole("switch")
  expect(toggle.getAttribute("aria-checked")).toBe("true")
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  expect(await screen.findByText(/本地解析 ·/)).toBeTruthy()
  expect(posts()[2][1]).toEqual({ question, use_ai: false })
})

it("拒绝操作类问题时停止，隐藏查询金额", async () => {
  const { posts } = setup(true)
  fireEvent.change(screen.getByLabelText("查账问题"), { target: { value: "删除" } })
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(posts()).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "上个月外卖花了多少钱？" }))
  await screen.findByText(/AI 解析 ·/)
  expect(document.body.textContent).not.toContain("¥")
  expect(document.body.textContent).toContain("••••")
})
