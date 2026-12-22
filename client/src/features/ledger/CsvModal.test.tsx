// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import * as bridge from "@/platform/bridge"
import type { Account, CsvImportResult, CsvPreviewRow } from "@/types/api"
import { CsvModal } from "./CsvModal"

const accounts = ["工行 4242", "招行 4242", "旧卡"].map((name, i) => ({
  id: i + 1, name, type: "bank", is_archived: i === 2,
})) as Account[]
const row = (key: string, line: number, patch: Partial<CsvPreviewRow> = {}): CsvPreviewRow => ({
  line_no: line, row_key: key, type: "expense", occurred_on: "2026-12-18", amount_cents: 1850,
  remark: line === 3 ? "早咖啡" : "下午咖啡", pay_method: "储蓄卡(4242)", account_id: 2,
  account_name: "招行 4242", account_match: "auto", status: "ready", category_name: "", reason: "", ...patch,
})
function preview(token: string, ...rows: CsvPreviewRow[]): CsvImportResult {
  const count = rows.filter((item) => item.status === "ready").length
  const unresolved = rows.filter((item) => item.status === "account_required").length
  return {
    dry_run: true, source: "wechat", duplicated: 0, matched_accounts: 0, ready_count: count, preview_token: token, imported: 0, unresolved_count: unresolved,
    skipped: rows.length - count - unresolved, errors: [], preview_rows: rows,
    account_breakdown: count ? [{ account_id: 2, account_name: "招行 4242", count, income_cents: 0,
      amount_cents: count * 1850, expense_cents: count * 1850 }] : [],
    conflicts: rows.filter((item) => item.status === "duplicate").map((item) => ({
      ...item, type: "expense", score: 88, reason: "同日同额", existing_id: 43,
      existing_account_name: "招行 4242", existing_remark: "手记咖啡",
    })),
  }
}
function open() {
  render(<CsvModal accounts={accounts} start="" end="" close={vi.fn()} />)
  select()
}
function select(name = "wx.csv", buffer = Promise.resolve(new TextEncoder().encode(name).buffer)) {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [{ name, arrayBuffer: () => buffer }] } })
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const ready = (count = 1) => screen.findByRole("button", { name: `确认导入 (${count} 笔)` }) as Promise<HTMLButtonElement>
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(["wechat", "alipay"])("标准 CSV 提醒重复入账风险，换成 %s 后恢复专属选项，来源以预检为准", async (source) => {
  const rows = Array.from({ length: 36 }, (_, i) => row(`row:${i + 2}`, i + 2, { account_match: "file", pay_method: "" }))
  const bill = { ...preview("bill", row("order", 3)), source }
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce({ ...preview("sky", ...rows), source: "sky" })
    .mockResolvedValueOnce(bill).mockResolvedValueOnce({ ...bill, preview_token: "changed" })
  open()
  screen.getByRole("group", { name: /仅适用于微信和支付宝账单/ })
  expect(button(/确认导入|导入 CSV/).classList.contains("w-full")).toBe(true)
  expect((await ready(36)).disabled).toBe(false)
  screen.getByText("跳过 0 笔")
  expect(screen.queryAllByRole("switch")).toHaveLength(0)
  expect(screen.queryByText(/核对银行名/)).toBeNull()
  screen.getByRole("button", { name: /确认导入/, description: /本账本导出.*重复入账.*同一来源的外部单号.*同日同额.*JSON 备份/ })
  expect(call).toHaveBeenCalledOnce()
  select("sky-ledger.csv")
  expect(screen.queryByText(/JSON 备份/)).toBeNull()
  await ready()
  screen.getByRole("group", { name: /仅适用于微信和支付宝账单/ })
  screen.getByRole("switch", { name: "根据支付方式自动匹配账户", checked: true })
  fireEvent.click(screen.getByRole("switch", { name: "默认跳过疑似重复的流水", checked: true }))
  await ready()
  expect(call.mock.calls[2][2]).toMatchObject({ dry_run: true, skip_manual_duplicates: false })
})

it("两杯同日同额咖啡保留第一笔后，重算第二笔跳过，令牌过期时仅重新预检", async () => {
  const first = row("WX_FORCE", 3)
  const second = row("WX_SKIP", 4)
  const initial = preview("a", { ...first, status: "duplicate" }, second)
  const after = preview("b", first, { ...second, status: "duplicate" })
  let resolve!: (p: CsvImportResult) => void
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(initial)
    .mockReturnValueOnce(new Promise((done) => { resolve = done }))
    .mockRejectedValueOnce(new Error("账单或匹配结果已变化"))
    .mockResolvedValueOnce({ ...after, preview_token: "c" })
    .mockResolvedValueOnce({ imported: 1, skipped: 1, batch_id: 9, errors: [] })
  open()
  expect((await ready()).disabled).toBe(false)
  screen.getByText("匹配分 88 · 同日同额")
  screen.getByText("招行 4242 #2 · 1 笔")
  expect(document.body.textContent).toContain("支出 ¥18.50")
  fireEvent.click(button("保留第 3 行"))
  expect(button("导入 CSV").disabled).toBe(true)
  expect(call.mock.calls[1][2]).toMatchObject({ dry_run: true, force_row_keys: ["WX_FORCE"] })
  await act(async () => resolve(after))
  expect(screen.queryByText("预计入账 2 笔")).toBeNull()
  screen.getByText("跳过 1 笔")
  button("保留第 4 行")
  fireEvent.click(await ready())
  await screen.findByText(/账单或匹配结果已变化/)
  await ready()
  expect(call).toHaveBeenCalledTimes(4)
  expect(call.mock.calls[2][2]).toEqual({ ...(call.mock.calls[1][2] as object), dry_run: false, preview_token: "b" })
  expect(call.mock.calls[3][2]).toEqual(call.mock.calls[1][2])
  fireEvent.click(await ready())
  await screen.findByText("批次 #9 · 已导入 1 笔，跳过 1 笔")
  expect(call.mock.calls[4][2]).toEqual({ ...(call.mock.calls[1][2] as object), dry_run: false, preview_token: "c" })
})

it("同尾号账户待确认时不可提交，逐行选定后只用本次指定账户", async () => {
  const item = row("WX", 3)
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("a", {
    ...item, account_id: 0, account_match: "ambiguous", account_name: "", status: "account_required",
  })).mockResolvedValueOnce(preview("b", { ...item, account_match: "manual" }))
  open()
  expect((await ready(0)).disabled).toBe(true)
  expect(screen.queryByText(/100%/)).toBeNull()
  const selectAccount = screen.getByRole("combobox", { name: "第 3 行入账账户" })
  fireEvent.keyDown(selectAccount, { key: "Enter" })
  expect(screen.queryByRole("option", { name: /旧卡/ })).toBeNull()
  fireEvent.click(await screen.findByRole("option", { name: /招行/ }))
  expect((await ready()).disabled).toBe(false)
  expect(call.mock.calls[1][2]).toMatchObject({ account_overrides: { WX: 2 }, dry_run: true })
})

it("重导时只有可恢复订单能选择恢复，既有流水不放行，预检与恢复选择不符则拦截", async () => {
  const recover = row("old", 3, { status: "recoverable", original_batch_id: 12, reason: "原流水已删除" })
  const live = row("live", 4, { status: "existing" })
  const ok = row("new", 5)
  const initial = preview("a", recover, live, ok)
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(initial).mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(initial).mockResolvedValueOnce(preview("b", { ...recover, status: "ready" }, live, ok))
  open()
  await ready()
  screen.getByText("原批次 #12")
  expect(screen.queryByRole("button", { name: /恢复第 4 行/ })).toBeNull()
  fireEvent.click(button("恢复第 3 行"))
  await screen.findByText(/选择与预检结果不一致/)
  expect((await ready()).disabled).toBe(true)
  fireEvent.click(button("取消恢复第 3 行"))
  await ready()
  fireEvent.click(button("恢复第 3 行"))
  expect((await ready(2)).disabled).toBe(false)
  expect(call.mock.calls[3][2]).toMatchObject({ restore_row_keys: ["old"], force_row_keys: [], dry_run: true })
})

it("晚到的文件和预检回包不能覆盖新选择，缺失令牌不能提交", async () => {
  let lateFile!: (value: ArrayBuffer) => void
  let lateResult!: (value: CsvImportResult) => void
  const call = vi.spyOn(bridge, "api").mockReturnValueOnce(new Promise((done) => { lateResult = done }))
    .mockResolvedValueOnce(preview("", row("new", 4)))
  open()
  await waitFor(() => expect(call).toHaveBeenCalledOnce())
  select("late.csv", new Promise((done) => { lateFile = done }))
  select("last.csv")
  expect((await ready()).disabled).toBe(true)
  await act(async () => {
    lateFile(new TextEncoder().encode("late").buffer)
    lateResult(preview("old-token", row("old", 3)))
  })
  screen.getByText("下午咖啡")
  expect(screen.queryByText("早咖啡")).toBeNull()
  expect((await ready()).disabled).toBe(true)
  expect(call).toHaveBeenCalledTimes(2)
})

it("AI 逐项采纳触发预检，改动其他选项后仍保留已选分类和剩余建议", async () => {
  const first = row("key-a", 3)
  const second = row("key-b", 4)
  const selected = preview("b", { ...first, category_id: 5, category_name: "饮品" }, second)
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("a", first, second))
    .mockResolvedValueOnce({ available: true, suggestions: [1, 2].map((i) => ({
      row_key: "item-" + i, category_id: 5, category_name: "饮品",
    })) }).mockResolvedValueOnce(selected).mockResolvedValueOnce({ ...selected, preview_token: "c" })
  open()
  await ready(2)
  expect(call).toHaveBeenCalledOnce()
  fireEvent.click(button(/确认范围并分析 2 笔/))
  fireEvent.click(await screen.findByRole("button", { name: "采纳第 3 行分类饮品" }))
  await ready(2)
  fireEvent.click(screen.getByRole("switch", { name: "根据支付方式自动匹配账户" }))
  await ready(2)
  button("取消采纳第 3 行分类饮品")
  button("采纳第 4 行分类饮品")
  expect(call.mock.calls.slice(2).map((args) => args[2])).toEqual([true, false].map((auto_match_account) =>
    expect.objectContaining({ dry_run: true, auto_match_account, category_overrides: { "key-a": 5 } })))
})

it("同一文件切换分流后又切回，即使参数相同也只允许最新预检回包提交", async () => {
  let late!: (value: CsvImportResult) => void
  let latest!: (value: CsvImportResult) => void
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("initial", row("a", 3)))
    .mockReturnValueOnce(new Promise((done) => { late = done }))
    .mockReturnValueOnce(new Promise((done) => { latest = done }))
    .mockResolvedValueOnce({ imported: 1, skipped: 0, batch_id: 1 })
  open()
  await ready()
  const auto = screen.getByRole("switch", { name: "根据支付方式自动匹配账户" })
  fireEvent.click(auto)
  fireEvent.click(auto)
  expect(call).toHaveBeenCalledTimes(3)
  expect(button("导入 CSV").disabled).toBe(true)
  await act(async () => latest(preview("latest", row("a", 3))))
  await act(async () => late(preview("old", row("a", 4))))
  expect(screen.queryByText("下午咖啡")).toBeNull()
  fireEvent.click(await ready())
  await screen.findByText(/批次 #1 · 已导入/)
  expect(call.mock.calls[3][2]).toEqual({ ...(call.mock.calls[0][2] as object), dry_run: false, preview_token: "latest" })
})

it("重新预检报错时不复用旧令牌，重试保留本次选择", async () => {
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("old", row("a", 3, { status: "duplicate" }), row("b", 4)))
    .mockRejectedValueOnce(new Error("")).mockResolvedValueOnce(preview("new", row("a", 3), row("b", 4)))
  open()
  await ready()
  fireEvent.click(button("保留第 3 行"))
  await screen.findByText("上次结果已失效")
  expect(button("导入 CSV").disabled).toBe(true)
  fireEvent.click(button("重新预检"))
  expect((await ready(2)).disabled).toBe(false)
  expect(call.mock.calls[2][2]).toMatchObject({ dry_run: true, force_row_keys: ["a"] })
  expect(call.mock.calls[2][2]).not.toHaveProperty("preview_token")
})
