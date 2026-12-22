// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { record, setActiveSyncUser, setOfflineState } from "./platform/bridge"
import { resetMemoryOfflineStore } from "./platform/offlineStore"
import { migrateLegacyLocalStorage } from "./platform/syncOutbox"
import {
  canForceConflict, clearSyncMemory, flushOutbox, getSyncStatus, hydrateOutbox,
  resolveOutboxConflict, saveTransactionOfflineAware,
} from "./platform/syncQueue"
import { stubOfflineDatabase } from "./test/offlineDatabase"
import type { OutboxPayload, SyncOp, Transaction } from "./types/api"

const clientKey = "fixture-1"
const body: OutboxPayload = {
  type: "expense", amount_cents: 1850, account_id: 1, category_id: 1,
  occurred_on: "2026-12-20", remark: "咖啡", tags: [],
}
const created: Transaction = {
  ...body, id: 8, client_key: clientKey, account_name: "储蓄卡", to_account_id: null, to_account_name: "",
  category_id: 1, category_name: "餐饮", category_icon: "coffee", tags: [], remark: "咖啡",
  exclude_from_stats: false, refund_of_id: null, refunded_cents: 0, external_source: "", external_ref: "",
  created_at: "2026-12-20T05:30:00Z", updated_at: "2026-12-20T05:30:00Z",
}
const latest = {
  ...created, updated_at: "2026-12-20T05:30:01Z", category_id: 2, category_name: "办公", remark: "可报销", tags: ["报销"],
}

function restart() { clearSyncMemory(); resetMemoryOfflineStore() }

beforeEach(() => {
  stubOfflineDatabase()
  setActiveSyncUser(1)
  setOfflineState(false)
})

afterEach(() => {
  restart()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

async function replayAfterEdit(server: Transaction, submitted = body) {
  const sent: SyncOp[] = []
  const send = vi.fn(async (url: string, init) => {
    if (url.endsWith("/transactions")) throw new TypeError("新增已入账，回执丢失")
    const [op] = JSON.parse(init.body).operations as SyncOp[]
    sent.push(op)
    const status = op.action === "create" ? "duplicate_ignored" : "applied"
    return Response.json({ results: [{ op_id: op.op_id, status, transaction: server }] })
  })
  vi.stubGlobal("fetch", send)
  await saveTransactionOfflineAware({ user: 1, clientKey, body: submitted })
  expect(send.mock.calls[0][1].headers.get("Idempotency-Key")).toBe(clientKey)
  const [row] = await hydrateOutbox(1)
  await saveTransactionOfflineAware({
    user: 1, clientKey: "fixture-edit", editId: row.temp_id, body: { ...submitted, amount_cents: 2300 },
  })
  restart()
  setOfflineState(false)
  const refresh = vi.fn()
  const result = await flushOutbox(1, refresh)
  expect(sent[0]).toMatchObject({ op_id: row.op_id, action: "create", client_key: clientKey, payload: { ...submitted, client_key: clientKey } })
  return { sent, send, result, refresh }
}

it("丢回执后 A 离线改金额、B 改分类备注标签，重放只核对原新增，重启仍可放弃本机修改", async () => {
  const { sent, send, result, refresh } = await replayAfterEdit(latest)
  expect(sent.map((op) => op.action)).toEqual(["create"])
  expect(send.mock.calls.map(([url, init]) => [init.method, new URL(url, location.href).pathname])).toEqual([
    ["POST", "/api/v1/transactions"], ["POST", "/api/v1/transactions/sync"],
  ])
  expect(refresh).toHaveBeenCalledOnce()
  expect(result).toEqual({ applied: 0, conflicts: 1, failed: false })
  restart()
  const rows = await hydrateOutbox(1)
  expect(rows).toMatchObject([{
    status: "conflict", action: "update", transaction_id: latest.id, client_key: clientKey,
    payload: { ...body, amount_cents: 2300, client_key: clientKey },
  }])
  const [conflict] = rows
  expect(conflict.server_transaction).toEqual(latest)
  expect(conflict.base_updated_at).toBeUndefined()
  expect(conflict.force).toBeFalsy()
  expect(getSyncStatus()).toMatchObject({ pendingCount: 0, conflictCount: 1 })
  await expect(saveTransactionOfflineAware({ user: 1, editId: latest.id, clientKey, body })).rejects.toThrow("冲突")
  await flushOutbox(1)
  await resolveOutboxConflict(1, conflict.op_id, "discard")
  expect(send).toHaveBeenCalledTimes(2)
  expect(await hydrateOutbox(1)).toEqual([])
})

it("用户明确核对重放冲突后才以新操作 ID 和核对版本提交，不传 force", async () => {
  const { sent } = await replayAfterEdit(latest)
  const [conflict] = await hydrateOutbox(1)
  expect(conflict?.status).toBe("conflict")
  expect(canForceConflict(conflict)).toBe(true)
  await resolveOutboxConflict(1, conflict.op_id, "force")
  expect(sent).toHaveLength(2)
  expect(sent[1]).toMatchObject({
    action: "update", transaction_id: latest.id, base_updated_at: latest.updated_at,
    payload: { ...body, amount_cents: 2300, client_key: clientKey },
  })
  expect(sent[1].op_id).not.toBe(conflict.op_id)
  expect(sent[1].force).toBeUndefined()
  expect(await hydrateOutbox(1)).toEqual([])
})

it.each([
  { remark: "可报销" }, { category_id: 2 }, { tags: ["报销"] }, { exclude_from_stats: true },
  { external_source: "bank" }, { external_ref: "order-id" }, { client_key: "different" },
])("重放时单一字段变更 %j 也不能静默覆盖", async (change) => {
  const server = { ...created, ...change, updated_at: latest.updated_at }
  const { sent } = await replayAfterEdit(server)
  expect(sent).toHaveLength(1)
  expect(await hydrateOutbox(1)).toMatchObject([{ status: "conflict", server_transaction: server }])
})

it.each([{ updated_at: "" }, { client_key: "different" }])("回执缺少版本或命中其他交易键时 %j 禁止自动或手动覆盖", async (change) => {
  const { sent } = await replayAfterEdit({ ...created, ...change })
  expect(sent).toHaveLength(1)
  const [conflict] = await hydrateOutbox(1)
  expect(conflict.status).toBe("conflict")
  expect(canForceConflict(conflict)).toBe(false)
  await expect(resolveOutboxConflict(1, conflict.op_id, "force")).rejects.toThrow("无法强制覆盖")
  expect(sent).toHaveLength(1)
})

it("服务端仅补齐默认值和显示信息时，继续按原 client_key 和已确认的新增版本提交编辑", async () => {
  const { sent, result } = await replayAfterEdit({ ...created, remark: "", client_key: undefined }, {
    type: "expense", amount_cents: 1850, account_id: 1, category_id: 1, occurred_on: body.occurred_on,
  })
  expect(result).toEqual({ applied: 2, conflicts: 0, failed: false })
  expect(sent).toHaveLength(2)
  expect(sent[1]).toMatchObject({
    action: "update", base_updated_at: created.updated_at, transaction_id: created.id,
    client_key: clientKey, payload: { amount_cents: 2300, client_key: clientKey },
  })
  expect(sent[1].force).toBeUndefined()
  expect(await hydrateOutbox(1)).toEqual([])
})

it("按服务端规则规范外部来源和单号后重放没有误报", async () => {
  const { sent } = await replayAfterEdit(
    { ...created, external_source: "bank", external_ref: "order-id" },
    { ...body, external_source: " Bank ", external_ref: " order-id " },
  )
  expect(sent.map((op) => op.action)).toEqual(["create", "update"])
  expect(await hydrateOutbox(1)).toEqual([])
})

it.each([true, false])("旧队列迁移后离线改备注仍先核对原始新增，另一设备改分类 %s", async (drift) => {
  const server = drift ? { ...created, category_id: 2, category_name: "办公", updated_at: latest.updated_at } : created
  const sent: SyncOp[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init) => {
    if (url.endsWith("/transactions")) throw new TypeError("旧版 POST 丢失回执")
    const [op] = JSON.parse(init.body).operations as SyncOp[]
    sent.push(op)
    const status = op.action === "create" ? "duplicate_ignored" : "applied"
    return Response.json({ results: [{ op_id: op.op_id, status, transaction: server }] })
  }))
  await record(body, 1, clientKey)
  expect(localStorage.getItem(`ledger::1:${clientKey}`)).toBe(JSON.stringify(body))
  await migrateLegacyLocalStorage("", 1, "web:1")
  expect(localStorage.getItem(`ledger::1:${clientKey}`)).toBeNull()
  const [row] = await hydrateOutbox(1)
  const edited = { ...body, remark: "加奶" }
  await saveTransactionOfflineAware({ user: 1, editId: row.temp_id, clientKey: "fixture-edit", body: edited })
  restart()
  setOfflineState(false)
  const result = await flushOutbox(1)
  expect(result).toEqual({ applied: drift ? 0 : 2, conflicts: drift ? 1 : 0, failed: false })
  expect(sent[0]).toMatchObject({ action: "create", client_key: clientKey, payload: { ...body, client_key: clientKey } })
  if (drift) {
    expect(sent).toHaveLength(1)
    expect(await hydrateOutbox(1)).toMatchObject([{ status: "conflict", payload: edited, server_transaction: server }])
  } else {
    expect(sent[1]).toMatchObject({ action: "update", base_updated_at: server.updated_at, payload: edited })
    expect(await hydrateOutbox(1)).toEqual([])
  }
})
