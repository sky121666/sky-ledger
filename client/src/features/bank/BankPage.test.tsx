// @vitest-environment jsdom
import { fireEvent, cleanup, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { Tool } from "./index"
import { encodeFile, type Report } from "./api"

const date = "2026-12-18"
const sheet = { format: "CSV · UTF-8", header_row: 1, headers: ["日期", "金额", "摘要"], columns: { date: 1, amount: 2, remark: 3 }, start_on: date, end_on: date }
const entry = { type: "expense", occurred_on: date, amount_cents: 1850, reference: "", remark: "咖啡" } as const
const preview: Report = {
  id: 0, account_id: 2, account_name: "日常卡", format: sheet.format, start_on: date, end_on: date, closing_cents: 6300,
  before_cents: 8150, ledger_cents: 8150, difference_cents: -1850, imported: 0, outside_count: 0, is_debt: false, created_at: "",
  preview_token: "verification", lines: [
    { ...entry, line_no: 2, status: "matched", recommended_id: 11, reason: "同日同额", locked: false },
    { ...entry, line_no: 3, status: "missing", remark: "另一杯咖啡", reason: "没有匹配流水", locked: false },
    { ...entry, line_no: 4, status: "duplicate", reason: "单号重复", locked: true },
  ],
  transactions: [{ ...entry, id: 11, source: "wechat", updated_at: "2026-12-18T00:00:00Z", status: "matched" }],
}
const saved: Report = { ...preview, id: 8, preview_token: undefined, imported: 1, ledger_cents: 6300, difference_cents: 0,
  created_at: "2026-12-18T00:00:00Z", lines: [
    { ...preview.lines[0], action: "link", transaction_id: 11 }, { ...preview.lines[1], action: "create", transaction_id: 12 },
    { ...preview.lines[2], action: "ignore" },
  ] }
const raw = new TextEncoder().encode("日期,金额,摘要\n20261218,-18.50,咖啡\n20261218,-18.50,另一杯咖啡\n20261218,-18.50,重复")

async function upload(mode = "normal") {
  const calls: { path: string, method: string, data?: Record<string, unknown> }[] = []
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    const path = url.replace("/api/v1/", "")
    calls.push({ path, method: opts.method!, data: opts.body ? JSON.parse(String(opts.body)) : undefined })
    if (path === "accounts") return Response.json({ items: [{ id: 1, name: "备用卡", type: "bank" }, { id: 2, name: "日常卡", type: "bank" }] })
    if (path === "bank/inspect") return Response.json(mode === "missing" ? { ...sheet, columns: { date: 1 } } : sheet)
    if (path === "bank/preview") return Response.json(mode === "invalid" ? { ...preview, preview_token: "" } : preview)
    if (path === "bank/confirm") {
      if (mode === "stale") return Response.json({ error: { message: "预览已过期" } }, { status: 409 })
      return Response.json(saved)
    }
    if (path === "bank/reports/8/unlink") return Response.json({ ...saved, lines: [{ ...saved.lines[0], released_at: "2026-12-19T00:00:00Z" }, ...saved.lines.slice(1)] })
    if (path === "bank/reports/8") return Response.json(saved)
    if (path.startsWith("bank/reports?")) return Response.json({ items: [saved], total: 1 })
    throw Error("未预期的路由 " + path)
  })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/tools/bank?account=2"]}>
    <ConfirmProvider><Tool /></ConfirmProvider>
  </MemoryRouter></QueryClientProvider>)
  await screen.findByText("日常卡")
  fireEvent.change(screen.getByLabelText("银行期末余额（元）"), { target: { value: "63" } })
  fireEvent.change(screen.getByLabelText("选择银行账单"), { target: { files: [{ name: "bank.csv", size: raw.length, arrayBuffer: () => raw.buffer }] } })
  await screen.findByText("核对列映射")
  return calls
}

async function open(mode = "normal") {
  const calls = await upload(mode)
  expect(button(/格式或列识别有误/).getAttribute("aria-expanded")).toBe("false")
  fireEvent.click(button("开始核对"))
  return calls
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("经 bridge 上传文件、预选账户、逐行补录、一对一关联、查详情和解除", async () => {
  const calls = await open()
  await screen.findByText(/将关联 #11 · 微信/)
  expect(calls.find((v) => v.path === "bank/inspect")?.data).toEqual({ content: btoa(String.fromCharCode(...raw)), header_row: 0 })
  const input = calls.find((v) => v.path === "bank/preview")?.data
  expect(input).toMatchObject({ account_id: 2, start_on: date, end_on: date, closing_cents: 6300, columns: sheet.columns })
  expect(screen.queryByRole("button", { name: "第 4 行补录" })).toBeNull()
  fireEvent.click(button("第 3 行关联流水"))
  screen.getByText("没有符合条件的可关联流水")
  fireEvent.click(button("第 2 行忽略"))
  fireEvent.click(button("第 3 行关联流水"))
  fireEvent.click(button(/关联 #11 · 微信/))
  screen.getByText("补录 0 笔 · 关联 1 笔 · 忽略 2 笔")
  fireEvent.click(button("重置选择"))
  fireEvent.click(button("第 3 行补录"))
  fireEvent.click(button("确认对账 · 补录 1 笔"))
  expect(calls.some((v) => v.path === "bank/confirm")).toBe(false)
  fireEvent.click(button("确认并保存"))
  await screen.findByText(/已补录 #12/)
  expect(calls.find((v) => v.path === "bank/confirm")?.data).toEqual({
    ...input, preview_token: "verification", decisions: [
      { line_no: 2, action: "link", transaction_id: 11 }, { line_no: 3, action: "create" }, { line_no: 4, action: "ignore" },
    ],
  })
  fireEvent.click(button("全部记录"))
  fireEvent.click(await screen.findByRole("button", { name: /#8 · 日常卡/ }))
  await screen.findByText(/已补录 #12/)
  fireEvent.click(screen.getAllByRole("button", { name: "解除关联" })[0])
  fireEvent.click(button("解除关联"))
  await screen.findByText(/已于.*解除关联/)
  expect(calls.find((v) => v.path.endsWith("/unlink"))?.data).toEqual({ transaction_id: 11 })
})

it("过期确认不自动重试，返回时保留同一份文件", async () => {
  const calls = await open("stale")
  fireEvent.click(await screen.findByRole("button", { name: /确认对账/ }))
  fireEvent.click(button("确认并保存"))
  await screen.findByText(/预览已过期/)
  expect(button(/确认对账/).disabled).toBe(true)
  expect(calls.filter((v) => v.path === "bank/confirm")).toHaveLength(1)
  fireEvent.click(button("返回调整"))
  await waitFor(() => expect(button("开始核对").disabled).toBe(false))
  expect(screen.getByText("bank.csv")).toBeTruthy()
})

it("预览没有凭据或文件超限时拦截", async () => {
  const calls = await open("invalid")
  await screen.findByText(/预览信息不完整/)
  expect(calls.some((v) => v.path === "bank/confirm")).toBe(false)
  await expect(encodeFile({ size: 4194305 } as File)).rejects.toThrow("4 MiB")
})


it("自动识别缺少金额列时展开映射", async () => {
  await upload("missing")
  expect(screen.getByText("核对列映射").closest(".collapse-grid")?.getAttribute("data-open")).toBe("true")
})

it("更改表头后保持展开，重新识别成功后收起", async () => {
  const calls = await upload()
  fireEvent.click(button(/格式或列识别有误/))
  const header = screen.getByLabelText("表头行号")
  fireEvent.change(header, { target: { value: "2" } })
  expect(header.closest(".collapse-grid")?.getAttribute("data-open")).toBe("true")
  expect(button("开始核对").disabled).toBe(true)
  fireEvent.click(button("重新识别"))
  await screen.findByText("核对列映射")
  expect(calls.filter(({ path }) => path === "bank/inspect").at(-1)?.data?.header_row).toBe(2)
  expect(button(/格式或列识别有误/).getAttribute("aria-expanded")).toBe("false")
})

async function renderBank(route: string, items: { id: number, name: string, type: string, is_archived?: boolean }[]) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/accounts")) return Response.json({ items })
    throw Error("未预期的路由 " + url)
  })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}>
    <ConfirmProvider><Tool /></ConfirmProvider>
  </MemoryRouter></QueryClientProvider>)
  return screen.findByRole("combobox", { name: "对账账户" })
}

it("未指定账户时默认预选第一个银行账户", async () => {
  const combo = await renderBank("/tools/bank", [
    { id: 1, name: "微信零钱", type: "wallet" },
    { id: 2, name: "招行储蓄卡", type: "bank" },
    { id: 3, name: "招行信用卡", type: "credit" },
  ])
  expect(combo.textContent).toContain("招行储蓄卡")
})

it("指定无效账户时回退预选信用卡并切换至期末欠款", async () => {
  const combo = await renderBank("/tools/bank?account=999", [
    { id: 1, name: "微信零钱", type: "wallet" },
    { id: 3, name: "招行信用卡", type: "credit" },
  ])
  expect(combo.textContent).toContain("招行信用卡")
  expect(screen.getByLabelText(/期末欠款/)).toBeTruthy()
})
