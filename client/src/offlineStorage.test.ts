// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, setActiveSyncUser, setOfflineState } from "./platform/bridge"
import { clearScopeSnapshots, getSnapshot, putSnapshot, resetMemoryOfflineStore } from "./platform/offlineStore"
import { syntheticTxFromItem } from "./platform/syncOverlay"
import { migrateLegacyLocalStorage } from "./platform/syncOutbox"
import {
  clearSyncMemory, deleteTransactionOfflineAware, enqueueOutboxCreate, enqueueOutboxDelete, enqueueOutboxUpdate,
  flushOutbox, getSyncStatus, hydrateOutbox, resolveOutboxConflict, saveTransactionOfflineAware, withLedgerReplacement,
} from "./platform/syncQueue"
import { stubOfflineDatabase } from "./test/offlineDatabase"
import type { SyncOp, Transaction } from "./types/api"

const body = {
  type: "expense" as const, amount_cents: 1850, account_id: 1, category_id: 2, occurred_on: "2026-12-18",
  remark: "咖啡", tags: [], to_account_id: null,
}
const original: Transaction = {
  ...body, id: 8, account_name: "储蓄卡", to_account_name: "", category_name: "餐饮", category_icon: "coffee",
  created_at: "2026-12-18T02:00:00Z", updated_at: "2026-12-18T02:00:00Z",
}
const save = () => saveTransactionOfflineAware({ user: 1, body, clientKey: "mock1" })
let db: ReturnType<typeof stubOfflineDatabase>

beforeEach(() => {
  db = stubOfflineDatabase()
  setActiveSyncUser(1)
  setOfflineState(true)
})

function restart() { clearSyncMemory(); resetMemoryOfflineStore() }

afterEach(() => {
  restart()
  localStorage.clear()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

it("A1 禁用 IndexedDB 时不假保存，恢复后用原键重试仅保存一次", async () => {
  vi.stubGlobal("indexedDB", undefined)
  await expect(save()).rejects.toThrow("本机存储不可用")
  expect(await hydrateOutbox(1)).toEqual([])
  restart()
  stubOfflineDatabase()
  expect(await hydrateOutbox(1)).toEqual([])
  await Promise.all([save(), save()])
  restart()
  expect(await hydrateOutbox(1)).toMatchObject([{ client_key: "mock1", payload: { amount_cents: 1850 } }])
})

it.each(["open", "blocked", "read", "put", "quota", "abort"] as const)("A1 %s 失败不产生本机操作，同会话可重试", async (failure) => {
  db.failNext = failure
  await expect(save()).rejects.toThrow(failure === "quota" ? "空间不足" : "无法保存")
  expect(await hydrateOutbox(1)).toEqual([])
  await expect(save()).resolves.toContain("已存本机")
  restart()
  expect(await hydrateOutbox(1)).toHaveLength(1)
})

it("A1 请求成功但事务尚未完成时，不报告已存本机", async () => {
  db.failNext = "hold"
  const onSaved = vi.fn()
  const pending = save().then(onSaved)
  await vi.waitFor(() => expect(db.resume).toBeTypeOf("function"))
  expect(onSaved).not.toHaveBeenCalled()
  db.resume!()
  await pending
  expect(onSaved).toHaveBeenCalledOnce()
})

it("队列和读取并发时，按最新内容合并本机操作，删除写入失败整体回滚", async () => {
  await Promise.all([
    enqueueOutboxCreate(1, "a", body), hydrateOutbox(1), enqueueOutboxCreate(1, "b", body),
    enqueueOutboxUpdate(1, 8, body, original.updated_at, { prev_tx: original }),
    enqueueOutboxUpdate(1, 8, { ...body, amount_cents: 2200 }),
  ])
  const rows = await hydrateOutbox(1)
  expect(rows).toHaveLength(3)
  expect(rows.find((i) => i.transaction_id === 8)?.payload?.amount_cents).toBe(2200)
  db.failNext = "quota"
  await expect(enqueueOutboxDelete(1, 8)).rejects.toThrow("空间不足")
  restart()
  expect(await hydrateOutbox(1)).toEqual(rows)
  await enqueueOutboxDelete(1, 8)
  expect((await hydrateOutbox(1)).map((i) => i.action).sort()).toEqual(["create", "create", "delete"])
})

it("断网回退写失败不重发请求，联机写成功不依赖本机存储", async () => {
  vi.stubGlobal("indexedDB", undefined)
  const send = vi.fn().mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(Response.json({ ok: true }))
  vi.stubGlobal("fetch", send)
  setOfflineState(false)
  await expect(save()).rejects.toThrow("无法保存")
  expect(send).toHaveBeenCalledOnce()
  setOfflineState(false)
  expect(await save()).toEqual(original)
  expect(await deleteTransactionOfflineAware(1, 8)).toBe("已删除")
  expect(send).toHaveBeenCalledTimes(3)
  expect(send.mock.calls[0][1].headers.get("Idempotency-Key")).toBe(send.mock.calls[1][1].headers.get("Idempotency-Key"))
})

it("旧队列迁移提交失败时保留原始本机记录，重试不重复", async () => {
  const key = "ledger::1:mock1"
  localStorage.setItem(key, JSON.stringify(body))
  db.failNext = "abort"
  await expect(migrateLegacyLocalStorage("", 1, "web:1")).rejects.toThrow("无法保存")
  expect(localStorage.getItem(key)).toBe(JSON.stringify(body))
  await migrateLegacyLocalStorage("", 1, "web:1")
  expect(localStorage.getItem(key)).toBeNull()
  expect(await hydrateOutbox(1)).toHaveLength(1)
})

it("上传期间编辑，回执写入中止后重启，先重放原请求再按新 ID 同步编辑", async () => {
  await save()
  const [row] = await hydrateOutbox(1)
  const sent: SyncOp[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const [op] = JSON.parse(init.body).operations as SyncOp[]
    sent.push(op)
    if (sent.length === 1) {
      await enqueueOutboxUpdate(1, row.temp_id!, { ...body, amount_cents: 3000 })
      db.failNext = "abort"
    }
    return Response.json({ results: [{ op_id: op.op_id, status: "applied", transaction: original }] })
  }))
  expect((await flushOutbox(1)).failed).toBe(true)
  restart()
  expect((await hydrateOutbox(1))[0].payload?.amount_cents).toBe(3000)
  expect((await flushOutbox(1)).failed).toBe(false)
  expect(sent).toHaveLength(3)
  expect(sent[1]).toEqual(sent[0])
  expect(sent[2].op_id).not.toBe(row.op_id)
  expect(sent[2]).toMatchObject({ action: "update", transaction_id: 8, base_updated_at: original.updated_at, payload: { amount_cents: 3000 } })
  expect(await hydrateOutbox(1)).toEqual([])
})

it.each(["update", "delete"] as const)("冲突换键和重试 %s 使用已确认版本，期间再次修改需再次确认", async (action) => {
  if (action === "update") await enqueueOutboxUpdate(1, 8, body, original.updated_at, { prev_tx: original })
  else await enqueueOutboxDelete(1, 8, original.updated_at, original)
  const sent: SyncOp[] = []
  const reviewed = { ...original, amount_cents: 2600, updated_at: "2026-12-18T03:00:00Z" }
  const newer = { ...reviewed, amount_cents: 2700, updated_at: "2026-12-18T04:00:00Z" }
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const [op] = JSON.parse(init.body).operations as SyncOp[]
    sent.push(op)
    return Response.json({ results: [{ op_id: op.op_id, status: "conflict", server_transaction: sent.length === 1 ? reviewed : newer }] })
  }))
  await flushOutbox(1)
  const [first] = await hydrateOutbox(1)
  db.failNext = "put"
  await expect(resolveOutboxConflict(1, first.op_id, "force")).rejects.toThrow("无法保存")
  restart()
  expect(await hydrateOutbox(1)).toEqual([first])
  await resolveOutboxConflict(1, first.op_id, "force")
  expect(sent[1].op_id).not.toBe(first.op_id)
  expect(sent[1].force).toBeUndefined()
  expect(sent[1].base_updated_at).toBe(reviewed.updated_at)
  restart()
  expect(await hydrateOutbox(1)).toMatchObject([{ status: "conflict", server_transaction: newer, meta: { prev_tx: reviewed } }])
  await expect(enqueueOutboxUpdate(1, 8, body)).rejects.toThrow("冲突")
  restart()
  expect(await hydrateOutbox(1)).toMatchObject([{ status: "conflict", server_transaction: newer }])
})

it.each(["transactions/import/batches", "transactions/import/batches/1", "transactions/8/delete-preview?mode=test", "recurring/7/resume-preview"])(
  "%s 只使用最新服务端结果，不读取或更新持久化旧预览", async (path) => {
    await putSnapshot("web:1", path, { stale: true })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ fresh: true })).mockRejectedValueOnce(new TypeError("offline")))
    expect(await api(path)).toEqual({ fresh: true })
    expect(await getSnapshot("web:1", path)).toEqual({ stale: true })
    await expect(api(path)).rejects.toThrow("离线")
  },
)

it("勾选旧稿后又改了备注，即使 created_at 未变也不能删除新稿", async () => {
  await save()
  const [before] = await hydrateOutbox(1)
  const selected = syntheticTxFromItem(before)!
  await enqueueOutboxUpdate(1, selected.id, { ...body, remark: "加奶" })
  await expect(enqueueOutboxDelete(1, selected.id, selected.updated_at, selected)).rejects.toThrow("删除冲突")
  const [latest] = await hydrateOutbox(1)
  expect(latest.created_at).toBe(before.created_at)
  expect(latest.payload?.remark).toBe("加奶")
  await enqueueOutboxDelete(1, selected.id, selected.updated_at, syntheticTxFromItem(latest)!)
  expect(await hydrateOutbox(1)).toEqual([])
})

it("正 ID 勾选后新增本机修改，拒绝旧服务端版本的批量删除", async () => {
  await enqueueOutboxUpdate(1, 8, body, original.updated_at, { prev_tx: original })
  await expect(enqueueOutboxDelete(1, 8, original.updated_at, original)).rejects.toThrow("删除冲突")
  expect(await hydrateOutbox(1)).toMatchObject([{ action: "update", transaction_id: 8 }])
})

it("替换账本拒绝并发写入和同步，异常退出释放锁，未提交或未同步写入拒绝替换", async () => {
  const replacing = vi.fn()
  await expect(withLedgerReplacement(async () => {
    await expect(save()).rejects.toThrow("正在替换账本")
    await expect(enqueueOutboxDelete(1, 8)).rejects.toThrow("正在替换账本")
    expect((await flushOutbox(1)).failed).toBe(true)
    await expect(withLedgerReplacement(replacing)).rejects.toThrow("无法替换")
    throw Error("模拟取消")
  })).rejects.toThrow("模拟取消")
  expect(await withLedgerReplacement(async () => 42)).toBe(42)
  db.failNext = "hold"
  const pending = save()
  await vi.waitFor(() => expect(db.resume).toBeTypeOf("function"))
  expect(getSyncStatus().pendingCount).toBe(0)
  await expect(withLedgerReplacement(replacing)).rejects.toThrow("无法替换")
  db.resume!()
  await pending
  expect(getSyncStatus().pendingCount).toBe(1)
  await expect(withLedgerReplacement(replacing)).rejects.toThrow("无法替换")
  expect(replacing).not.toHaveBeenCalled()
})

it("清理快照限定当前账本，保留队列和其他账本，丢弃迟到的旧请求", async () => {
  await save()
  await putSnapshot("web:1", "accounts", { id: 1 })
  await putSnapshot("web:2", "accounts", { id: 2 })
  let respond!: (r: Response) => void
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { respond = resolve }))
  const slow = api("accounts")
  await clearScopeSnapshots("web:1")
  respond(Response.json({ id: 1 }))
  await expect(slow).rejects.toThrow("账本已切换")
  expect(await getSnapshot("web:1", "accounts")).toBeUndefined()
  restart()
  expect(await getSnapshot("web:1", "accounts")).toBeUndefined()
  expect(await getSnapshot("web:2", "accounts")).toEqual({ id: 2 })
  expect(await hydrateOutbox(1)).toHaveLength(1)
})

it("旧表单不能用未经用户确认的 200 元服务端版本覆盖 18.50 元冲突", async () => {
  await enqueueOutboxUpdate(1, 8, { ...body, remark: "加奶" }, original.updated_at, { prev_tx: original })
  const [item] = await hydrateOutbox(1)
  const opened = syntheticTxFromItem(item)!
  const server_transaction = { ...original, amount_cents: 20000, updated_at: "2026-12-19T02:00:00Z" }
  const send = vi.fn().mockResolvedValueOnce(Response.json({ results: [{ op_id: item.op_id, status: "conflict", server_transaction }] }))
  vi.stubGlobal("fetch", send)
  await flushOutbox(1)
  await expect(saveTransactionOfflineAware({
    user: 1, editId: 8, body: { ...body, remark: "加冰" }, clientKey: "another",
    baseUpdatedAt: opened.updated_at, meta: { prev_tx: opened },
  })).rejects.toThrow("冲突")
  await flushOutbox(1)
  expect(send).toHaveBeenCalledOnce()
  expect(await hydrateOutbox(1)).toMatchObject([{ op_id: item.op_id, status: "conflict", server_transaction, payload: { remark: "加奶" } }])
})

it.each([true, false])("联机新增丢失响应后不能取消负 ID，重启后按原幂等键核对再发后续修改，首次存储失败 %s", async (retry) => {
  setOfflineState(false)
  const sent: SyncOp[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init) => {
    if (url.endsWith("/transactions")) {
      expect(init.headers.get("Idempotency-Key")).toBe("mock1")
      throw new TypeError("response lost")
    }
    const [op] = JSON.parse(init.body).operations as SyncOp[]
    sent.push(op)
    return Response.json({ results: [{ op_id: op.op_id, status: sent.length === 1 ? "duplicate_ignored" : "applied", transaction: original }] })
  }))
  if (retry) {
    db.failNext = "quota"
    await expect(save()).rejects.toThrow("空间不足")
  }
  await save()
  restart()
  const [row] = await hydrateOutbox(1)
  await expect(enqueueOutboxDelete(1, row.temp_id!)).rejects.toThrow("无法取消")
  await enqueueOutboxUpdate(1, row.temp_id!, { ...body, amount_cents: 2300 })
  expect((await flushOutbox(1)).failed).toBe(false)
  expect(sent).toMatchObject([
    { action: "create", client_key: "mock1", payload: { ...body, client_key: "mock1" } },
    { action: "update", transaction_id: 8, base_updated_at: original.updated_at, payload: { amount_cents: 2300 } },
  ])
  expect(await hydrateOutbox(1)).toEqual([])
})
