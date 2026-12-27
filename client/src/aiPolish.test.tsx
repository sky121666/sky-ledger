// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults } from "./core"
import { ConfirmProvider } from "./components/ui"
import { ReportAiSummaryCard } from "./components/blocks"
import { Quick } from "./features/ledger"

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("一句话记多笔支持勾选移除并携带独立幂等键批量入账", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const drafts = [
    { type: "expense", amount_cents: 1200, occurred_on: "2026-12-20", remark: "早饭", suggested_category_id: 2, suggested_category_name: "餐饮", suggested_account_id: 7, suggested_account_name: "招行卡" },
    { type: "expense", amount_cents: 3500, occurred_on: "2026-12-20", remark: "打车", suggested_category_id: 3, suggested_category_name: "交通", suggested_account_id: 7, suggested_account_name: "招行卡" },
    { type: "expense", amount_cents: 2800, occurred_on: "2026-12-20", remark: "星巴克", suggested_category_id: 4, suggested_category_name: "饮品", suggested_account_id: 7, suggested_account_name: "招行卡" },
  ]
  const txCalls: Array<{ key: string | null; body: Record<string, unknown> }> = []
  let nextId = 100
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("quick-entry")) return Response.json({ source: "ai", draft: drafts[0], drafts })
    if (url.endsWith("transactions") && init?.method === "POST") {
      const headers = new Headers(init.headers)
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      txCalls.push({ key: headers.get("Idempotency-Key") ?? String(body.client_key ?? ""), body })
      return Response.json({ id: nextId++, ...body, account_name: "招行卡" })
    }
    if (url.includes("accounts")) return Response.json({ items: [{ id: 7, name: "招行卡", icon: "credit-card" }] })
    if (url.includes("categories")) return Response.json({ items: [{ id: 2, name: "餐饮", icon: "utensils" }] })
    return Response.json({ items: [] })
  })
  vi.stubGlobal("fetch", fetchMock)
  const close = vi.fn()
  const onSaved = vi.fn()

  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, quick: vi.fn(), update: vi.fn() }}>
          <ConfirmProvider>
            <Quick close={close} onSaved={onSaved} initialAiOpen />
          </ConfirmProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )

  const input = await screen.findByPlaceholderText("例如：昨天午饭 28 元", {}, { timeout: 5000 })
  fireEvent.change(input, { target: { value: "早饭 12 块，打车 35，星巴克 28，都刷招行卡" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))

  expect(await screen.findByText("识别到 3 笔", {}, { timeout: 5000 })).toBeTruthy()
  fireEvent.click(await screen.findByLabelText("移除 星巴克", {}, { timeout: 5000 }))
  expect(await screen.findByText("识别到 2 笔", {}, { timeout: 5000 })).toBeTruthy()

  fireEvent.click(screen.getByRole("button", { name: /批量入账 \(2\)/ }))
  await waitFor(() => {
    expect(txCalls).toHaveLength(2)
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  }, { timeout: 5000 })
  expect(txCalls.map((c) => c.body.amount_cents)).toEqual([1200, 3500])
  expect(txCalls[0].key).toBeTruthy()
  expect(txCalls[0].key).not.toBe(txCalls[1].key)
})

it("AI 简评卡片按需触发、切换周期重置、支持金额隐藏与总开关关闭", async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { scope: string; month?: string }
    return Response.json({
      source: "ai",
      scope: body.scope,
      period: body.month ?? "2026-12",
      headline: "本月净结余 ¥6800.00，收支平稳",
      highlights: ["总收入 ¥10000.00，净支出 ¥3200.00"],
      suggestions: ["保持当前储蓄节奏"],
    })
  })
  vi.stubGlobal("fetch", fetchMock)

  const { rerender } = render(
    <AppContext.Provider value={{ user: 1, prefs: defaults, quick: vi.fn(), update: vi.fn() }}>
      <ReportAiSummaryCard scope="month" month="2026-12" />
    </AppContext.Provider>,
  )

  // Mount does NOT auto-request
  expect(fetchMock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "生成简评" }))

  expect(await screen.findByText("本月净结余 ¥6800.00，收支平稳")).toBeTruthy()
  expect(screen.getByText("AI 诊断")).toBeTruthy()
  expect(screen.getByText("总收入 ¥10000.00，净支出 ¥3200.00")).toBeTruthy()
  expect(screen.getByText("保持当前储蓄节奏")).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledTimes(1)

  // Mask amounts when hide_amounts is true
  rerender(
    <AppContext.Provider value={{ user: 1, prefs: { ...defaults, hide_amounts: true }, quick: vi.fn(), update: vi.fn() }}>
      <ReportAiSummaryCard scope="month" month="2026-12" />
    </AppContext.Provider>,
  )
  expect(screen.getByText("本月净结余 ¥****，收支平稳")).toBeTruthy()

  // Switching period resets previous summary
  rerender(
    <AppContext.Provider value={{ user: 1, prefs: defaults, quick: vi.fn(), update: vi.fn() }}>
      <ReportAiSummaryCard scope="month" month="2026-11" />
    </AppContext.Provider>,
  )
  expect(screen.queryByText(/本月净结余/)).toBeNull()
  expect(screen.getByRole("button", { name: "生成简评" })).toBeTruthy()

  // Hidden when ai_enabled=false
  rerender(
    <AppContext.Provider value={{ user: 1, prefs: { ...defaults, ai_enabled: false }, quick: vi.fn(), update: vi.fn() }}>
      <ReportAiSummaryCard scope="month" month="2026-11" />
    </AppContext.Provider>,
  )
  expect(screen.queryByLabelText("AI 简评")).toBeNull()
})
