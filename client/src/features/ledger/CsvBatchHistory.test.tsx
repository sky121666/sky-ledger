// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import * as bridge from "@/platform/bridge"
import type { Account, CsvBatch, CsvBatchRow } from "@/types/api"
import { CsvBatchHistory } from "./CsvBatchHistory"
import { batchPath, undoCsvBatch } from "./csvBatchApi"

const accounts = [{ id: 2, name: "招行", type: "bank" }] as Account[]
const batch: CsvBatch = { id: 5, source: "alipay", created_at: "2026-12-19T13:13:13Z", imported: 2, skipped: 1, duplicated: 1, undone: 0 }
const first: CsvBatchRow = {
  line_no: 2, row_key: "a", type: "expense", occurred_on: "2026-12-18", amount_cents: 1850,
  remark: "午餐", account_name: "招行", account_id: 2, pay_method: "储蓄卡", category_name: "餐饮",
  account_match: "auto", status: "imported", reason: "", current_reason: "", can_restore: false, can_undo: true,
}
const second: CsvBatchRow = { ...first, line_no: 3, row_key: "b", remark: "晚餐", current_reason: "流水已修改", can_undo: false }
const skipped: CsvBatchRow = { ...first, line_no: 4, row_key: "c", remark: "早餐", status: "duplicate",
  reason: "疑似重复，同日同额", can_undo: false, can_restore: true }
const history = { ...batch, undo_token: "before-restore", preview_rows: [first, second, skipped] }
const detailPath = batchPath + "/5"

function History({ changed, initialId = 0 }: { changed: () => void; initialId?: number }) {
  const [busy, setBusy] = useState(false)
  return <QueryClientProvider client={client}>
    <ConfirmProvider>
      <CsvBatchHistory initialId={initialId} accounts={accounts} busy={busy} setBusy={setBusy} onChanged={changed} onBack={vi.fn()} />
    </ConfirmProvider>
  </QueryClientProvider>
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

it("批次历史按页读取，撤销前确认，只撤销未修改记录并刷新状态", async () => {
  const changed = vi.fn()
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce({ items: [batch], total: 31 })
    .mockResolvedValueOnce({ items: [{ ...batch, id: 1 }], total: 31 })
    .mockResolvedValueOnce({ items: [batch], total: 31 })
    .mockResolvedValueOnce(history)
    .mockResolvedValueOnce({ undone: 1, skipped: 1, errors: ["第 3 行：流水已修改"] })
    .mockResolvedValueOnce({ ...history, undone: 1, preview_rows: [
      { ...first, current_reason: "已撤销", can_undo: false, can_restore: true }, second, skipped,
    ] })
  render(<History changed={changed} />)
  fireEvent.click(await screen.findByText("下一页"))
  await screen.findByText("#1 · 支付宝账单")
  expect(call.mock.calls[1][0]).toBe(batchPath + "?page=2&page_size=30")
  fireEvent.click(screen.getByText("上一页"))
  fireEvent.click(await screen.findByText("#5 · 支付宝账单"))
  await screen.findByText("流水已修改")
  screen.getByText("疑似重复，同日同额")
  const undo = screen.getByRole("button", { name: "撤销未修改记录 (1 笔)" })
  fireEvent.click(undo)
  fireEvent.click(await screen.findByRole("button", { name: "取消" }))
  expect(call).toHaveBeenCalledTimes(4)
  fireEvent.click(undo)
  fireEvent.click(await screen.findByRole("button", { name: "确认撤销" }))
  await screen.findByText("本次撤销 1 笔，跳过 1 笔")
  screen.getByText("第 3 行：流水已修改")
  await screen.findByText("已撤销")
  screen.getByText("恢复第 2 行")
  expect(call.mock.calls[4]).toEqual([detailPath + "/undo", "POST", { undo_token: history.undo_token }])
  expect(call.mock.calls[5][0]).toBe(detailPath)
  expect(changed).toHaveBeenCalledOnce()
})

it.each([skipped, { ...first, can_undo: false, can_restore: true, current_reason: "原流水已删除" }])(
  "历史订单 $row_key 恢复前预检，过期后重新确认并打开新批次", async (row) => {
    const changed = vi.fn()
    const preview = { dry_run: true, ready_count: 1, skipped: 0, unresolved_count: 0, source: "alipay",
      preview_token: "r1", preview_rows: [{ ...row, status: "ready", original_batch_id: 5 }] }
    const call = vi.spyOn(bridge, "api")
    const writes: unknown[] = []
    let prechecks = 0
    call.mockImplementation(async (path, _method, data) => {
      if (path === detailPath) return { ...history, preview_rows: [row] }
      if (path === batchPath + "/6") return { ...batch, id: 6, undo_token: "new-batch", preview_rows: [{ ...row, status: "imported", can_restore: false }] }
      if (path !== detailPath + "/restore") throw Error("unexpected request")
      if ((data as { dry_run: boolean }).dry_run) return { ...preview, preview_token: "r" + ++prechecks }
      writes.push(data)
      if (writes.length === 1) throw Error("预检过期")
      return { imported: 1, skipped: 0, batch_id: 6 }
    })
    render(<History changed={changed} initialId={5} />)
    fireEvent.click(await screen.findByText(`恢复第 ${row.line_no} 行`))
    await screen.findByText("原批次 #5")
    expect(call.mock.calls[1]).toEqual([detailPath + "/restore", "POST", { row_key: row.row_key, dry_run: true }])
    expect(writes).toHaveLength(0)
    fireEvent.click(screen.getByText("确认恢复"))
    await screen.findByText(/预检过期/)
    await waitFor(() => expect(prechecks).toBe(2))
    expect(writes).toHaveLength(1)
    fireEvent.click(screen.getByText("确认恢复"))
    await screen.findByText("#6 · 支付宝账单")
    expect(writes).toEqual(["r1", "r2"].map((preview_token) => ({ row_key: row.row_key, dry_run: false, preview_token })))
    expect(changed).toHaveBeenCalledOnce()
  },
)

it.each([undefined, "", "   "])("缺少有效的撤销令牌 %s 时，禁止提交并可刷新详情", async (undo_token) => {
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce({ ...history, undo_token }).mockResolvedValueOnce(history)
  render(<History changed={vi.fn()} initialId={5} />)
  const button = await screen.findByRole("button", { name: /撤销未修改记录/ }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(screen.queryByRole("alertdialog")).toBeNull()
  await expect(undoCsvBatch(5, undo_token as string)).rejects.toThrow(/刷新/)
  expect(call).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "刷新批次详情" }))
  await waitFor(() => expect(button.disabled).toBe(false))
  expect(call.mock.calls.map(([path]) => path)).toEqual([detailPath, detailPath])
})

it("确认弹窗期间备份替换同 ID 批次，只提交点击时的令牌，失效刷新后须再次确认", async () => {
  const changed = vi.fn()
  const replacement = { ...history, undo_token: "after-restore", preview_rows: [{ ...first, remark: "替换后的订单" }] }
  let refresh!: (data: unknown) => void
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(history)
    .mockRejectedValueOnce(new Error("批次已变化"))
    .mockReturnValueOnce(new Promise((done) => { refresh = done }))
    .mockResolvedValueOnce({ undone: 1, skipped: 0, errors: [] })
    .mockResolvedValueOnce({ ...replacement, undone: 1, preview_rows: [] })
  render(<History changed={changed} initialId={5} />)
  const undo = await screen.findByRole("button", { name: /撤销未修改记录/ }) as HTMLButtonElement
  fireEvent.click(undo)
  const confirm = await screen.findByRole("button", { name: "确认撤销" })
  act(() => { client.setQueryData([detailPath], replacement) })
  await screen.findByText("替换后的订单")
  fireEvent.click(confirm)
  await screen.findByText(/批次已变化.*重新确认/)
  expect(call.mock.calls[1]).toEqual([detailPath + "/undo", "POST", { undo_token: "before-restore" }])
  expect(call.mock.calls[2][0]).toBe(detailPath)
  expect(undo.disabled).toBe(true)
  await act(async () => refresh({ ...replacement, preview_rows: [{ ...first, remark: "已刷新订单" }] }))
  await screen.findByText("已刷新订单")
  expect(changed).not.toHaveBeenCalled()
  expect(call).toHaveBeenCalledTimes(3)
  expect(screen.queryByRole("alertdialog")).toBeNull()
  fireEvent.click(undo)
  expect(call).toHaveBeenCalledTimes(3)
  fireEvent.click(await screen.findByRole("button", { name: "确认撤销" }))
  await screen.findByText("本次撤销 1 笔，跳过 0 笔")
  expect(call.mock.calls[3]).toEqual([detailPath + "/undo", "POST", { undo_token: "after-restore" }])
  expect(changed).toHaveBeenCalledOnce()
})

it("撤销失效后若读取新详情也失败，旧缓存不能用于再次撤销", async () => {
  const call = vi.spyOn(bridge, "api").mockResolvedValueOnce(history)
    .mockRejectedValueOnce(new Error("批次或可撤销记录已变化，请刷新明细后重新确认"))
    .mockRejectedValueOnce(new Error("读取失败"))
    .mockResolvedValueOnce({ ...history, undo_token: "new-token" })
  render(<History changed={vi.fn()} initialId={5} />)
  const undo = await screen.findByRole("button", { name: /撤销未修改记录/ }) as HTMLButtonElement
  fireEvent.click(undo)
  fireEvent.click(await screen.findByRole("button", { name: "确认撤销" }))
  await screen.findByText(/读取失败/)
  expect(undo.disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  await waitFor(() => expect(undo.disabled).toBe(false))
  expect(call.mock.calls.map(([path]) => path)).toEqual([detailPath, detailPath + "/undo", detailPath, detailPath])
})
