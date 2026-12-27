// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { Tool } from "./index"
import type { Report } from "./api"

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("展示微信/支付宝支付方式与行内账户选择，并按行提交 account_id 与 payment_channel", async () => {
  const date = "2026-12-18"
  const calls: { path: string; data?: Record<string, unknown> }[] = []
  const sheet = {
    format: "CSV · UTF-8",
    header_row: 1,
    headers: ["交易时间", "金额", "交易对方", "支付方式"],
    columns: { date: 1, amount: 2, remark: 3, payment_method: 4 },
    payment_channel: "wechat",
    start_on: date,
    end_on: date,
  }
  const preview: Report = {
    id: 0, account_id: 1, account_name: "微信零钱", format: sheet.format, payment_channel: "wechat",
    start_on: date, end_on: date, closing_cents: 5000, before_cents: 6000, ledger_cents: 6000,
    difference_cents: -1000, imported: 0, outside_count: 0, is_debt: false, created_at: "",
    preview_token: "tok-route",
    lines: [
      {
        line_no: 2, occurred_on: date, type: "expense", amount_cents: 1000, remark: "星巴克", reference: "WX1",
        status: "missing", reason: "未找到匹配流水", locked: false,
        payment_method: "招行信用卡(1234)", payment_channel: "wechat", suggested_account_id: 2,
      },
    ],
    transactions: [],
  }
  const saved: Report = {
    ...preview, id: 19, preview_token: undefined, imported: 1, created_at: "2026-12-18T10:00:00Z",
    lines: [{ ...preview.lines[0], action: "create", transaction_id: 88, account_id: 3 }],
  }
  const raw = new TextEncoder().encode("交易时间,金额,交易对方,支付方式\n2026-12-18,-10.00,星巴克,招行信用卡(1234)")

  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    const path = url.replace("/api/v1/", "")
    calls.push({ path, data: opts.body ? JSON.parse(String(opts.body)) : undefined })
    if (path === "accounts") {
      return Response.json({ items: [
        { id: 1, name: "微信零钱", type: "wallet", balance_cents: 5000 },
        { id: 2, name: "招行信用卡 1234", type: "credit", balance_cents: 0 },
        { id: 3, name: "零钱通", type: "wallet", balance_cents: 2000 },
      ] })
    }
    if (path === "bank/inspect") return Response.json(sheet)
    if (path === "bank/preview") return Response.json(preview)
    if (path === "bank/confirm") return Response.json(saved)
    throw Error("unexpected " + path)
  })

  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/tools/bank?account=1"]}>
    <ConfirmProvider><Tool /></ConfirmProvider>
  </MemoryRouter></QueryClientProvider>)

  await screen.findByText("微信零钱")
  fireEvent.change(screen.getByLabelText("选择银行账单"), {
    target: { files: [{ name: "wechat.csv", size: raw.length, arrayBuffer: () => raw.buffer }] },
  })
  await screen.findByText("核对列映射")
  fireEvent.click(screen.getByRole("button", { name: "开始核对" }))

  const select = await screen.findByLabelText("第 2 行入账账户") as HTMLSelectElement
  expect(screen.getByText("微信 · 招行信用卡(1234)")).toBeTruthy()
  expect(select.value).toBe("2")

  fireEvent.change(select, { target: { value: "3" } })
  fireEvent.click(screen.getByRole("button", { name: "第 2 行补录" }))
  fireEvent.click(screen.getByRole("button", { name: "确认对账 · 补录 1 笔" }))
  fireEvent.click(screen.getByRole("button", { name: "确认并保存" }))

  await waitFor(() => expect(calls.some((c) => c.path === "bank/confirm")).toBe(true))
  expect(calls.find((c) => c.path === "bank/confirm")?.data?.decisions).toEqual([
    { line_no: 2, action: "create", account_id: 3, payment_channel: "wechat" },
  ])
})
