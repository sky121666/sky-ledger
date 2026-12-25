// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import * as bridge from "@/platform/bridge"
import type { CsvImportResult, CsvPreviewRow } from "@/types/csv"
import { CsvAiCategoryPanel } from "./CsvAiCategoryPanel"
import { useCsvAiCategoryAssist } from "./useCsvAiCategoryAssist"

const line = (i: number, patch: Partial<CsvPreviewRow> = {}): CsvPreviewRow => ({
  row_key: `WX-MOCK-${i}`, occurred_on: "2026-12-18", type: "expense", amount_cents: 1850,
  line_no: i, remark: `模拟咖啡店 · WX-MOCK-${i} · 订单号：SHOP-90878 · 招行储蓄卡(4242) · 13800138000`,
  pay_method: "招行储蓄卡(4242)", account_id: 1, account_match: "auto", account_name: "招行",
  category_name: "", status: "ready", reason: "", ...patch,
})
const input = (rows: CsvPreviewRow[]): CsvImportResult => ({
  source: "wechat", dry_run: true, imported: 0, skipped: 0, errors: [], unresolved_count: 0,
  ready_count: rows.length, preview_rows: rows, account_breakdown: [], conflicts: [], duplicated: 0, matched_accounts: 0,
})
const many = input(Array.from({ length: 64 }, (_, i) => line(i + 1)))
type Payload = { type: string; items: Array<{ row_key: string; text: string }> }
function classify(body: Payload) {
  return { available: true, suggestions: body.items.map(({ row_key }) => ({ row_key, category_id: 1, category_name: "饮品", confidence: 1 })) }
}
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("覆盖 67 笔待入账项，按收支分批，跳过、已分类、转账、尾号、订单号和原始键都不发送", async () => {
  const preview = input([
    ...many.preview_rows, ...[65, 66, 67].map((n) => line(n, { type: "income" })),
    line(68, { category_id: 2 }), line(69, { type: "transfer" }),
    ...(["invalid", "skipped", "duplicate", "existing", "account_required", "recoverable"] as const)
      .map((status, i) => line(70 + i, { status, remark: "不得发送" })),
  ])
  const calls = vi.spyOn(bridge, "api").mockImplementation(async (_path, _method, data) => classify(data as Payload))
  const { result } = renderHook(() => useCsvAiCategoryAssist(preview, {}, true))
  expect(calls).not.toHaveBeenCalled()
  expect(result.current.remaining).toBe(67)
  await act(() => result.current.run())
  await act(() => result.current.run())
  const payloads = calls.mock.calls.map((call) => call[2] as Payload)
  expect(payloads.map((body) => [body.type, body.items.length])).toEqual([["expense", 50], ["expense", 14], ["income", 3]])
  const items = payloads.flatMap((p) => p.items)
  expect(new Set(items.map((item) => item.row_key)).size).toBe(67)
  expect(JSON.stringify(payloads)).not.toMatch(/不得发送|WX|招行|储蓄卡|4242|13800138000|SHOP|90878|1850|2026-/)
  expect(items[0]).toEqual({ row_key: "item-1", text: "模拟咖啡店" })
  expect(result.current.suggestions.map((s) => s.item.row_key)).toEqual(preview.preview_rows.slice(0, 67).map((r) => r.row_key))
  expect(result.current.remaining).toBe(0)
})

it("第二批失败后保留首批建议，只重试剩余的 14 笔", async () => {
  const calls = vi.spyOn(bridge, "api").mockImplementationOnce(async (_path, _method, data) => classify(data as Payload))
    .mockRejectedValueOnce(new Error("服务暂不可用")).mockImplementation(async (_path, _method, data) => classify(data as Payload))
  const { result } = renderHook(() => useCsvAiCategoryAssist(many, {}, true))
  await act(() => result.current.run())
  expect(result.current.remaining).toBe(14)
  expect(result.current.suggestions).toHaveLength(50)
  expect(result.current.message).toBe("服务暂不可用")
  await act(() => result.current.run())
  expect(result.current.remaining).toBe(0)
  expect((calls.mock.calls[2][2] as Payload).items).toHaveLength(14)
  expect(result.current.suggestions).toHaveLength(64)
})

it("预检已失效时停止后续批次，晚到的 AI 回包不会覆盖新结果", async () => {
  let finish!: (value: unknown) => void
  const calls = vi.spyOn(bridge, "api").mockReturnValueOnce(new Promise((done) => { finish = done }))
    .mockImplementation(async (_path, _method, data) => classify(data as Payload))
  const { result, rerender } = renderHook(({ preview, active }) => useCsvAiCategoryAssist(preview, {}, active),
    { initialProps: { preview: many, active: true } })
  let task!: Promise<void>
  act(() => { task = result.current.run() })
  rerender({ preview: many, active: false })
  await act(() => result.current.run())
  expect(calls).toHaveBeenCalledOnce()
  rerender({ preview: input([line(3)]), active: true })
  await act(() => result.current.run())
  await act(async () => {
    finish({ available: true, suggestions: [{ row_key: "item-3", category_id: 99 }] })
    await task
  })
  expect(calls).toHaveBeenCalledTimes(2)
  expect(result.current.suggestions).toHaveLength(1)
  expect(result.current.suggestions[0].item).toMatchObject({ category_id: 1, row_key: "WX-MOCK-3" })
  expect(result.current.progress).toBe("")
})

it("未获服务商授权时只尝试首批，标准 CSV 不调用分类", async () => {
  const calls = vi.spyOn(bridge, "api").mockResolvedValue({ available: false, suggestions: [], message: "需要授权" })
  const { result, rerender } = renderHook((preview: CsvImportResult) => useCsvAiCategoryAssist(preview, {}, true), { initialProps: many })
  await act(() => result.current.run())
  expect(result.current.message).toBe("需要授权")
  expect(result.current.remaining).toBe(64)
  rerender({ ...many, source: "sky" })
  await act(() => result.current.run())
  expect(calls).toHaveBeenCalledOnce()
  expect(result.current.remaining).toBe(0)
})

it("面板支持一键全部采纳与取消全选", async () => {
  const preview = input([line(1), line(2)])
  vi.spyOn(bridge, "api").mockImplementation(async (_path, _method, data) => classify(data as Payload))
  const onChange = vi.fn()
  const { rerender } = render(<CsvAiCategoryPanel preview={preview} applied={{}} enabled onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: /确认范围并分析 2 笔/ }))
  const adoptAll = await screen.findByRole("button", { name: "全部采纳" })
  fireEvent.click(adoptAll)
  expect(onChange).toHaveBeenCalledWith({ "WX-MOCK-1": 1, "WX-MOCK-2": 1 })
  rerender(<CsvAiCategoryPanel preview={preview} applied={{ "WX-MOCK-1": 1, "WX-MOCK-2": 1 }} enabled onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: "取消全选" }))
  expect(onChange).toHaveBeenLastCalledWith({})
})
