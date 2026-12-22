// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import * as ui from "@/components/ui"
import * as core from "@/core"
import * as bridge from "@/platform/bridge"
import { resetMemoryOfflineStore } from "@/platform/offlineStore"
import { applyTransactionsOverlay } from "@/platform/syncOverlay"
import * as queue from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { batchDeleteTransactions } from "./batchTransactions"
import { useLedgerBatch } from "./useLedgerBatch"
import { useTransactionDelete } from "./useTransactionDelete"

const body = {
  type: "expense" as const, amount_cents: 1850, account_id: 1, category_id: 1, tags: [],
  occurred_on: "2026-12-20", remark: "咖啡", to_account_id: null,
}
const remote = {
  ...body, id: 8, client_key: "fixture-1", account_name: "储蓄卡", to_account_name: "",
  category_name: "餐饮", category_icon: "coffee", created_at: "2026-12-20T05:30:00Z", updated_at: "2026-12-20T05:30:00Z",
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  queue.clearSyncMemory()
  resetMemoryOfflineStore()
  bridge.setOfflineState(false)
  vi.unstubAllGlobals()
})

function setup() {
  stubOfflineDatabase()
  const notify = vi.spyOn(core, "notify").mockImplementation(() => {})
  const request = vi.spyOn(bridge, "api").mockImplementation(async (path) => {
    if (path === "transactions") throw new TypeError("新增回执丢失")
    if (path === "transactions/8/delete-preview") return { transaction: remote, refunds: [] }
    return { deleted: 1, conflicts: [] }
  })
  const confirm = vi.fn(async () => true)
  vi.spyOn(ui, "useConfirm").mockReturnValue(confirm)
  const lostResponse = async () => {
    await queue.saveTransactionOfflineAware({ user: 1, body, clientKey: remote.client_key })
    bridge.setOfflineState(false)
    const snapshot = applyTransactionsOverlay("transactions", {
      items: [remote], total: 1, income_cents: 0, expense_cents: 1850, page: 1, page_size: 30,
    }, queue.getSyncStatus().items)
    expect(snapshot.items).toEqual([remote])
    return snapshot.items[0]
  }
  return { request, notify, confirm, lostResponse }
}

it("回执丢失后重新读到正 ID 交易，单删在预览前被同键待传新增拦截", async () => {
  const { request, notify, confirm, lostResponse } = setup()
  const visible = await lostResponse()
  const { result } = renderHook(useTransactionDelete)
  const done = vi.fn()
  await act(async () => { await result.current.requestDelete(visible, done) })
  expect(request.mock.calls.map(([path]) => path)).toEqual(["transactions"])
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("待同步"))
  expect(confirm).not.toHaveBeenCalled()
  expect(done).not.toHaveBeenCalled()
})

it.each([false, true])("批删跳过仅 payload 同键的正式交易，仍处理其他交易和本机取消，离线 %s", async (offline) => {
  const { request, lostResponse } = setup()
  const visible = await lostResponse()
  const [pending] = queue.getSyncStatus().items
  const other = { ...remote, id: 9, client_key: "" }
  const local = { ...remote, id: -10, client_key: "draft", _pending: true }
  const enqueue = vi.spyOn(queue, "enqueueOutboxDelete").mockResolvedValue("完成")
  bridge.setOfflineState(offline)
  const result = await batchDeleteTransactions([visible, other, local], 1, [{ ...pending, client_key: undefined }])
  expect(result?.conflicts).toEqual([{ id: visible.id, message: expect.stringContaining("待同步") }])
  expect(enqueue.mock.calls.map(([, id]) => id)).toEqual(offline ? [-10, 9] : [-10])
  if (offline) expect(request).toHaveBeenCalledOnce()
  else expect(request).toHaveBeenCalledWith("transactions/batch-delete", "POST", {
    ids: [9], base_versions: { 9: other.updated_at },
  })
})

it.each(["单删", "批删"])("%s 等待确认期间队列载入同键新增，确认时再次拦截", async (action) => {
  const { request, confirm, lostResponse } = setup()
  confirm.mockImplementationOnce(async () => { await lostResponse(); return true })
  const { result } = renderHook(() => ({ single: useTransactionDelete(), batch: useLedgerBatch(vi.fn()) }))
  if (action === "单删") {
    await act(async () => { await result.current.single.requestDelete(remote, vi.fn()) })
  } else {
    act(() => result.current.batch.toggle(remote))
    await act(async () => { await result.current.batch.remove() })
    expect(result.current.batch.dialog).toBeTruthy()
  }
  expect(confirm).toHaveBeenCalledOnce()
  expect(request.mock.calls.some(([, method]) => method === "DELETE")).toBe(false)
  expect(request.mock.calls.some(([path]) => path === "transactions/batch-delete")).toBe(false)
})
