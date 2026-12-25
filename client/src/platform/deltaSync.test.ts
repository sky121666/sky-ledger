// @vitest-environment jsdom
import { onlineManager, QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { bookScope, verifyPrincipal } from "./bookSession"
import { clearAuthToken, server, setActiveSyncUser, setAuthToken, setOfflineState } from "./bridge"
import {
  DELTA_RESUME_COOLDOWN_MS,
  pullSyncDelta,
  readDeltaCursor,
  resetDeltaSyncState,
  startDeltaSyncLoop,
  writeDeltaCursor,
} from "./deltaSync"
import { getSnapshot, putSnapshot, resetMemoryOfflineStore } from "./offlineStore"
import { clearSyncMemory, saveTransactionOfflineAware, startSyncLoop } from "./syncQueue"

let appStateHandler: ((state: { isActive: boolean }) => void) | null = null
const appListenerRemove = vi.fn(async () => {})

vi.hoisted(() => { localStorage.server = "https://delta.invalid" })
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
  registerPlugin: () => ({}),
}))
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (event: string, cb: (state: { isActive: boolean }) => void) => {
      if (event === "appStateChange") appStateHandler = cb
      return { remove: appListenerRemove }
    },
  },
}))

const queryClient = new QueryClient()
let stopDelta: (() => void) | undefined
let stopSync: (() => void) | undefined

function loginAs(user: number, book?: { id: string; name: string; kind: "family"; role: "viewer" | "editor" }) {
  verifyPrincipal(user, book, true)
  setAuthToken("token-" + user)
  setActiveSyncUser(user)
}

function seedQueries(keys: string[]) {
  for (const key of keys) queryClient.setQueryData([key], { ok: true })
}

beforeEach(() => {
  stubOfflineDatabase()
  queryClient.mount()
  appStateHandler = null
  appListenerRemove.mockClear()
  resetDeltaSyncState()
  setOfflineState(false)
  onlineManager.setOnline(true)
})

afterEach(() => {
  stopDelta?.()
  stopDelta = undefined
  stopSync?.()
  stopSync = undefined
  clearSyncMemory()
  clearAuthToken()
  setActiveSyncUser(0)
  setOfflineState(false)
  onlineManager.setOnline(true)
  resetDeltaSyncState()
  queryClient.unmount()
  queryClient.clear()
  resetMemoryOfflineStore()
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("sky_delta_cursor_v1:")) localStorage.removeItem(key)
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("首次初始化游标调用 /sync/status 并持久化，不触发多余失效", async () => {
  loginAs(1)
  seedQueries(["status", "preferences", "transactions?month=2026-12", "accounts"])
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")
  const fetchMock = vi.fn(async (url: string) => {
    expect(url).toBe("https://delta.invalid/api/v1/sync/status")
    return Response.json({ book_epoch: "epoch-v1", latest_seq: 42, server_time: "2026-12-25T10:00:00Z" })
  })
  vi.stubGlobal("fetch", fetchMock)

  const res = await pullSyncDelta(queryClient)
  expect(res).toEqual({
    status: "initialized",
    changes: 0,
    domains: [],
    cursor: { book_epoch: "epoch-v1", last_seq: 42, updated_at: "2026-12-25T10:00:00Z" },
  })
  expect(readDeltaCursor(bookScope(server(), 1))).toEqual({
    book_epoch: "epoch-v1",
    last_seq: 42,
    updated_at: "2026-12-25T10:00:00Z",
  })
  expect(invalidateSpy).not.toHaveBeenCalled()
})

it("增量拉取按 entity_type 精准失效对应业务域，不触碰无关查询并推进游标", async () => {
  loginAs(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "epoch-v1", last_seq: 10, updated_at: "2026-12-25T09:00:00Z" })
  seedQueries([
    "status",
    "preferences",
    "budgets",
    "widgets/bundle?month=2026-12",
    "tags",
    "analytics/tags",
    "accounts",
    "inventory?tab=all",
    "liabilities/overview",
    "devices",
  ])

  const fetchMock = vi.fn(async (url: string) => {
    expect(url).toBe("https://delta.invalid/api/v1/sync/pull?since_seq=10&limit=200&book_epoch=epoch-v1")
    return Response.json({
      book_epoch: "epoch-v1",
      changes: [
        { seq: 11, entity_type: "budgets", entity_id: 1, client_key: "b1", op: "upsert", payload: {}, updated_at: "2026-12-25T10:01:00Z", actor_device_id: "d2" },
        { seq: 12, entity_type: "tags", entity_id: 3, client_key: "t3", op: "upsert", payload: {}, updated_at: "2026-12-25T10:02:00Z", actor_device_id: "d2" },
      ],
      next_seq: 12,
      has_more: false,
    })
  })
  vi.stubGlobal("fetch", fetchMock)

  const res = await pullSyncDelta(queryClient)
  expect(res.status).toBe("pulled")
  expect(res.changes).toBe(2)
  expect(res.domains).toEqual(["budgets", "tags"])
  expect(readDeltaCursor(scope)?.last_seq).toBe(12)

  expect(queryClient.getQueryState(["budgets"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["widgets/bundle?month=2026-12"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["tags"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["analytics/tags"])?.isInvalidated).toBe(true)

  expect(queryClient.getQueryState(["status"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["preferences"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["accounts"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["inventory?tab=all"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["liabilities/overview"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["devices"])?.isInvalidated).toBe(false)
})

it("无变更（changes 为空）时零失效、零重渲染", async () => {
  loginAs(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "epoch-v1", last_seq: 12, updated_at: "2026-12-25T10:00:00Z" })
  seedQueries(["transactions?month=2026-12", "accounts", "budgets"])
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries")

  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    book_epoch: "epoch-v1",
    changes: [],
    next_seq: 12,
    has_more: false,
  })))

  const res = await pullSyncDelta(queryClient)
  expect(res.status).toBe("noop")
  expect(res.changes).toBe(0)
  expect(res.domains).toEqual([])
  expect(invalidateSpy).not.toHaveBeenCalled()
})

it("分页 has_more 连续拉取并在安全上限 10 页截断", async () => {
  loginAs(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "epoch-v1", last_seq: 0, updated_at: "2026-12-25T10:00:00Z" })
  seedQueries(["accounts", "categories?type=expense", "inventory"])

  const urls: string[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url)
    const seq = Number(new URL(url).searchParams.get("since_seq"))
    const next = seq + 1
    return Response.json({
      book_epoch: "epoch-v1",
      changes: [{
        seq: next,
        entity_type: next % 2 === 0 ? "categories" : "accounts",
        entity_id: next,
        client_key: "k-" + next,
        op: "upsert",
        payload: {},
        updated_at: "2026-12-25T10:00:00Z",
        actor_device_id: "d2",
      }],
      next_seq: next,
      has_more: true,
    })
  }))

  const res = await pullSyncDelta(queryClient)
  expect(urls).toHaveLength(10)
  expect(urls[0]).toContain("since_seq=0")
  expect(urls[9]).toContain("since_seq=9")
  expect(res.status).toBe("pulled")
  expect(res.changes).toBe(10)
  expect(readDeltaCursor(scope)?.last_seq).toBe(10)
  expect(queryClient.getQueryState(["accounts"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["categories?type=expense"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["inventory"])?.isInvalidated).toBe(false)
})

it("遇到 409 reset_required 时清空本地游标与离线快照，重置到 latest_seq 并全量失效非认证查询", async () => {
  loginAs(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "old-epoch", last_seq: 88, updated_at: "2026-12-25T08:00:00Z" })
  await putSnapshot(scope, "accounts", { items: [{ id: 1, name: "旧现金" }] })
  seedQueries(["status", "preferences", "accounts", "transactions?month=2026-12", "inventory"])

  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/sync/pull")) {
      return Response.json({ error: { code: "reset_required", message: "账本已重置" } }, { status: 409 })
    }
    if (url.includes("/sync/status")) {
      return Response.json({ book_epoch: "new-epoch-v2", latest_seq: 5, server_time: "2026-12-25T12:00:00Z" })
    }
    throw Error("unexpected " + url)
  }))

  const res = await pullSyncDelta(queryClient)
  expect(res.status).toBe("reset")
  expect(readDeltaCursor(scope)).toEqual({
    book_epoch: "new-epoch-v2",
    last_seq: 5,
    updated_at: "2026-12-25T12:00:00Z",
  })
  expect(await getSnapshot(scope, "accounts")).toBeUndefined()
  expect(queryClient.getQueryState(["accounts"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["transactions?month=2026-12"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["inventory"])?.isInvalidated).toBe(true)
  expect(queryClient.getQueryState(["status"])?.isInvalidated).toBe(false)
  expect(queryClient.getQueryState(["preferences"])?.isInvalidated).toBe(false)
})

it("多用户与多账本游标完全隔离，不串游标", async () => {
  loginAs(1)
  const user1Main = bookScope(server(), 1)
  writeDeltaCursor(user1Main, { book_epoch: "u1-main", last_seq: 100, updated_at: "2026-12-25T10:00:00Z" })

  loginAs(2)
  const user2Main = bookScope(server(), 2)
  expect(user2Main).not.toBe(user1Main)
  expect(readDeltaCursor(user2Main)).toBeNull()

  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/sync/status")) {
      return Response.json({ book_epoch: "u2-main", latest_seq: 7, server_time: "2026-12-25T11:00:00Z" })
    }
    throw Error("unexpected " + url)
  }))
  const init2 = await pullSyncDelta(queryClient)
  expect(init2.status).toBe("initialized")
  expect(readDeltaCursor(user2Main)?.last_seq).toBe(7)
  expect(readDeltaCursor(user1Main)?.last_seq).toBe(100)

  const familyBook = { id: "a".repeat(32), name: "家庭账本", kind: "family" as const, role: "viewer" as const }
  loginAs(1, familyBook)
  const memberScope = bookScope(server(), 1)
  expect(memberScope).not.toBe(user1Main)
  expect(readDeltaCursor(memberScope)).toBeNull()
})

it("离线、未认证、404 不支持时静默跳过绝不报错", async () => {
  const fetchMock = vi.fn(async () => Response.json({ error: { code: "not_found", message: "404" } }, { status: 404 }))
  vi.stubGlobal("fetch", fetchMock)

  // 未认证态
  expect(await pullSyncDelta(queryClient)).toMatchObject({ status: "skipped", reason: "unauthenticated" })
  expect(fetchMock).not.toHaveBeenCalled()

  // 离线态
  loginAs(1)
  setOfflineState(true)
  expect(await pullSyncDelta(queryClient)).toMatchObject({ status: "skipped", reason: "offline" })
  expect(fetchMock).not.toHaveBeenCalled()

  // 服务端 404 不支持
  setOfflineState(false)
  expect(await pullSyncDelta(queryClient)).toMatchObject({ status: "skipped", reason: "unsupported" })
  expect(fetchMock).toHaveBeenCalledOnce()
})

it("online 恢复先冲刷 Outbox 再拉取增量，visibilitychange 遵守 15s 冷却且支持 appStateChange", async () => {
  loginAs(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "epoch-v1", last_seq: 20, updated_at: "2026-12-25T10:00:00Z" })
  setOfflineState(true)
  onlineManager.setOnline(false)

  await saveTransactionOfflineAware({
    user: 1,
    clientKey: "offline-order-1",
    body: { type: "expense", amount_cents: 1500, occurred_on: "2026-12-25", account_id: 1 },
  })

  const callOrder: string[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/transactions/sync")) {
      callOrder.push("outbox")
      const [op] = JSON.parse(String(init?.body)).operations
      return Response.json({ results: [{ op_id: op.op_id, status: "applied" }] })
    }
    if (url.includes("/sync/pull")) {
      callOrder.push("delta")
      return Response.json({ book_epoch: "epoch-v1", changes: [], next_seq: 20, has_more: false })
    }
    throw Error("unexpected " + url)
  }))

  let now = 1_000_000
  vi.spyOn(Date, "now").mockImplementation(() => now)
  let visible = false
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden")

  stopSync = startSyncLoop(1, queryClient, async () => {}, () => pullSyncDelta(queryClient))
  stopDelta = startDeltaSyncLoop(1, queryClient)

  // online 恢复：先 outbox，再 delta
  onlineManager.setOnline(true)
  window.dispatchEvent(new Event("online"))
  await vi.waitFor(() => expect(callOrder).toEqual(["outbox", "delta"]))

  // 距上次拉取不足 15s，visibilitychange 不触发
  now += DELTA_RESUME_COOLDOWN_MS - 1_000
  visible = true
  document.dispatchEvent(new Event("visibilitychange"))
  await new Promise((r) => setTimeout(r, 20))
  expect(callOrder).toEqual(["outbox", "delta"])

  // 超过 15s 后 visibilitychange 自动触发
  now += 2_000
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.waitFor(() => expect(callOrder).toEqual(["outbox", "delta", "delta"]))
  await new Promise((r) => setTimeout(r, 10))

  // 超过 15s 后 Capacitor appStateChange(isActive: true) 自动触发
  expect(appStateHandler).toBeTypeOf("function")
  now += DELTA_RESUME_COOLDOWN_MS + 100
  appStateHandler!({ isActive: true })
  await vi.waitFor(() => expect(callOrder).toEqual(["outbox", "delta", "delta", "delta"]))
})
