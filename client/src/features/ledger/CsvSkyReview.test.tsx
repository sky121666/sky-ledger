// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import * as bridge from "@/platform/bridge"
import type { Account, CsvImportResult, CsvPreviewRow } from "@/types/api"
import { CsvModal } from "./CsvModal"

const account = { id: 2, name: "工资卡", type: "bank", is_archived: false } as Account
const existing = (line: number): CsvPreviewRow => ({
  line_no: line, row_key: "row:" + line, type: "expense", occurred_on: "2026-12-18", amount_cents: 2500,
  remark: "午餐", pay_method: "", account_id: 2, account_name: "工资卡", account_match: "file",
  status: "existing", category_name: "", reason: "本账本导出的流水已存在", transaction_id: 70 + line,
})
const original: CsvPreviewRow = { ...existing(3), row_key: "original:opaque", status: "duplicate", transaction_id: undefined, reason: "已有相同内容" }
const refund: CsvPreviewRow = {
  ...original, line_no: 4, row_key: "refund:opaque", type: "income", amount_cents: 500,
  remark: "退餐费", status: "invalid", reason: "请先核对第 3 行原支出",
}
const conflict = {
  ...original, type: "expense" as const, score: 100, reason: "账户、日期、金额等一致",
  existing_id: 12, existing_remark: "午餐", existing_account_name: "工资卡",
}

function preview(token: string, ...rows: CsvPreviewRow[]): CsvImportResult {
  const count = rows.filter((item) => item.status === "ready").length
  return {
    dry_run: true, source: "sky", preview_token: token, imported: 0, matched_accounts: 0, unresolved_count: 0,
    ready_count: count, skipped: rows.length - count, duplicated: rows.filter(r => ["existing", "duplicate"].includes(r.status)).length,
    errors: [], preview_rows: rows, account_breakdown: [], conflicts: rows.some(r => r.row_key === original.row_key) ? [conflict] : [],
  }
}
function select() {
  const file = { name: "sky-ledger.csv", arrayBuffer: async () => new TextEncoder().encode("test").buffer }
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })
}
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement
const ready = (count: number) => screen.findByRole("button", { name: `确认导入 (${count} 笔)` }) as Promise<HTMLButtonElement>

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  HTMLElement.prototype.scrollIntoView = vi.fn()
  render(<CsvModal accounts={[account]} start="" end="" close={vi.fn()} />)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("本账本 36 笔均已存在，翻页可核对已有流水，无强制保留或提交", async () => {
  const rows = Array.from({ length: 36 }, (_, i) => existing(i + 2))
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("same", ...rows))
  select()
  const submit = await ready(0)
  expect(submit.disabled).toBe(true)
  screen.getByText("跳过 36 笔")
  screen.getByText(/无需再次导入/)
  fireEvent.click(button("已有记录 36"))
  screen.getByText("已有流水 #72")
  expect(screen.queryByText(/已有订单/)).toBeNull()
  expect(screen.queryByRole("button", { name: /保留第/ })).toBeNull()
  fireEvent.click(button("下一页"))
  screen.getByText("已有流水 #107")
  fireEvent.click(submit)
  expect(call).toHaveBeenCalledOnce()
  expect(call.mock.calls[0][2]).toMatchObject({ dry_run: true, force_row_keys: [] })
})

it("旧 CSV 的疑似原支出默认跳过，保留后复核关联退款，仅提交最新预检的两笔", async () => {
  const initial = preview("old", existing(2), original, refund)
  const updated = preview("new", existing(2), { ...original, status: "ready" }, {
    ...refund, status: "ready", reason: "退款关联第 3 行原支出",
  })
  let resolve!: (p: CsvImportResult) => void
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(initial)
    .mockReturnValueOnce(new Promise((done) => { resolve = done }))
    .mockResolvedValueOnce({ imported: 2, skipped: 1, batch_id: 7 })
  select()
  expect((await ready(0)).disabled).toBe(true)
  fireEvent.click(button("无效行 1"))
  screen.getByText("请先核对第 3 行原支出")
  fireEvent.click(button("疑似重复 1"))
  expect(screen.getAllByRole("article")).toHaveLength(1)
  screen.getByText(/已有流水 #12 · 午餐 · 工资卡/)
  expect(screen.queryByText(/匹配分/)).toBeNull()
  fireEvent.click(button("保留第 3 行"))
  expect(call.mock.calls[1][2]).toMatchObject({ dry_run: true, force_row_keys: [original.row_key] })
  expect(button("导入 CSV").disabled).toBe(true)
  await act(async () => resolve(updated))
  const confirm = await ready(2)
  expect(confirm.disabled).toBe(false)
  button("取消保留第 3 行")
  fireEvent.click(button("将入账 2"))
  expect(screen.getAllByRole("article")).toHaveLength(2)
  screen.getByText("退款关联第 3 行原支出")
  fireEvent.click(confirm)
  await screen.findByText("批次 #7 · 已导入 2 笔，跳过 1 笔")
  expect(call.mock.calls[2][2]).toEqual({ ...(call.mock.calls[1][2] as object), dry_run: false, preview_token: "new" })
})

it("保留后预检缺失对照时禁止提交，重置后已有流水不能沿用旧选择", async () => {
  const initial = preview("old", original)
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...preview("stale", { ...original, status: "ready" }), conflicts: [] })
    .mockResolvedValueOnce(preview("same", { ...existing(3), row_key: original.row_key }))
  select()
  await ready(0)
  fireEvent.click(button("保留第 3 行"))
  expect((await ready(1)).disabled).toBe(true)
  screen.getByText(/选择与预检结果不一致/)
  fireEvent.click(button("重置行选择"))
  expect((await ready(0)).disabled).toBe(true)
  expect(screen.queryByRole("button", { name: /保留第/ })).toBeNull()
  expect(call.mock.calls[2][2]).toMatchObject({ dry_run: true, force_row_keys: [] })
})

it("先选退款再保留原支出，退款不再冲突时可单独取消过期选择，保留原支出选择", async () => {
  const match = { ...conflict, row_key: refund.row_key, existing_id: 13, type: "income", amount_cents: 500 }
  const both = [conflict, match]
  const linked = preview("linked", { ...original, status: "ready" }, { ...refund, status: "ready", reason: "关联第 3 行原支出" })
  const call = vi.spyOn(bridge, "api")
    .mockResolvedValueOnce({ ...preview("old", original, { ...refund, status: "duplicate" }), conflicts: both })
    .mockResolvedValueOnce({ ...preview("pending", original, refund), conflicts: both })
    .mockResolvedValueOnce(linked)
    .mockResolvedValueOnce({ ...linked, preview_token: "clean" })
  select()
  await ready(0)
  fireEvent.click(button("疑似重复 2"))
  fireEvent.click(button("保留第 4 行"))
  expect((await ready(0)).disabled).toBe(true)
  fireEvent.click(button("保留第 3 行"))
  expect((await ready(2)).disabled).toBe(true)
  fireEvent.click(button("取消保留第 4 行"))
  expect((await ready(2)).disabled).toBe(false)
  expect(call.mock.calls[3][2]).toMatchObject({ dry_run: true, force_row_keys: [original.row_key] })
})

it("未选择保留的冲突被标为将入账时，不能直接确认导入", async () => {
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("inconsistent", { ...original, status: "ready" }))
  select()
  const submit = await ready(1)
  expect(submit.disabled).toBe(true)
  screen.getByText(/选择与预检结果不一致/)
  fireEvent.click(submit)
  expect(call).toHaveBeenCalledOnce()
})

it("移动端导入按钮始终位于滚动正文外的固定底栏", async () => {
  cleanup()
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.spyOn(bridge, "api").mockResolvedValueOnce(preview("same", existing(2)))
  render(<CsvModal accounts={[account]} start="" end="" close={vi.fn()} />)
  const body = screen.getByText("选择账单文件").closest(".overflow-y-auto")
  const footer = button("导入 CSV").closest("div.shrink-0")
  expect(footer).toBeTruthy()
  expect(body?.nextElementSibling).toBe(footer)
  select()
  expect(footer?.contains(await ready(0))).toBe(true)
})
