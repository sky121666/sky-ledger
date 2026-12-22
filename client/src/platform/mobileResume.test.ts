// @vitest-environment jsdom
import { onlineManager, QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import type { SyncOp } from "@/types/api"
import { verifyPrincipal } from "./bookSession"
import { clearAuthToken, server, setActiveSyncUser, setAuthToken, setOfflineState } from "./bridge"
import { buildScope, listOutbox, resetMemoryOfflineStore } from "./offlineStore"
import { clearSyncMemory, flushOutbox, getSyncStatus, saveTransactionOfflineAware, startSyncLoop } from "./syncQueue"

vi.hoisted(() => { localStorage.server = "https://resume.invalid" })
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
  registerPlugin: () => ({}),
}))

const client = new QueryClient()
let visible = false
let stop: (() => void) | undefined
function visibility(next: boolean) {
  visible = next
  document.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
  stubOfflineDatabase()
  client.mount()
  visible = false
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden")
})

afterEach(() => {
  stop?.()
  stop = undefined
  clearSyncMemory()
  clearAuthToken()
  setActiveSyncUser(0)
  setOfflineState(false)
  onlineManager.setOnline(true)
  client.unmount()
  client.clear()
  resetMemoryOfflineStore()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function offlineEntry(user: number, cents: number) {
  verifyPrincipal(user, undefined, true)
  setAuthToken("fixture-" + user)
  setActiveSyncUser(user)
  setOfflineState(true)
  await saveTransactionOfflineAware({
    user, clientKey: "same-local-key",
    body: { type: "expense", amount_cents: cents, occurred_on: "2026-12-22", account_id: 1 },
  })
  const [item] = await listOutbox(buildScope(server(), user))
  clearSyncMemory()
  return item.op_id
}

function controlledSync() {
  const sends: Array<{ headers: Headers; operations: SyncOp[]; reply: (status: string) => void; drop: () => void }> = []
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    if (url !== server() + "/api/v1/transactions/sync" || init.method !== "POST") return reject(Error("意外请求"))
    const operations: SyncOp[] = JSON.parse(String(init.body)).operations
    sends.push({
      headers: new Headers(init.headers), operations,
      reply: status => resolve(Response.json({ results: operations.map(({ op_id }) => ({ op_id, status })) })),
      drop: () => reject(new TypeError("同步回执丢失")),
    })
  }))
  return sends
}

it("回前台与重连同时触发只补传一次，丢失回执后再次可见时重用原操作", async () => {
  const sends = controlledSync()
  const id = await offlineEntry(1, 625)
  const refresh = vi.fn(async () => {})
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  window.dispatchEvent(new Event("offline"))
  stop = startSyncLoop(1, client, refresh)
  await vi.waitFor(() => expect(getSyncStatus().pendingCount).toBe(1))
  visibility(true)
  expect(getSyncStatus().syncing).toBe(false)
  visibility(false)
  online.mockReturnValue(true)
  onlineManager.setOnline(true)
  visibility(false)
  expect(getSyncStatus().syncing).toBe(false)
  visibility(true)
  window.dispatchEvent(new Event("online"))
  visibility(true)
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  expect(sends[0].operations).toMatchObject([{ op_id: id, payload: { amount_cents: 625 } }])
  sends[0].drop()
  await vi.waitFor(() => expect(getSyncStatus()).toMatchObject({ syncing: false, pendingCount: 1, offline: true }))
  expect(refresh).not.toHaveBeenCalled()
  visibility(false)
  visibility(true)
  await vi.waitFor(() => expect(sends).toHaveLength(2))
  expect(sends[1].operations).toEqual(sends[0].operations)
  sends[1].reply("duplicate_ignored")
  await vi.waitFor(() => expect(getSyncStatus()).toMatchObject({ syncing: false, pendingCount: 0, offline: false }))
  expect(refresh).toHaveBeenCalledOnce()
  expect(await listOutbox(buildScope(server(), 1))).toEqual([])
  stop()
  stop = undefined
  visibility(true)
  expect(getSyncStatus().syncing).toBe(false)
})

it("切用户后旧回执不清队列、不刷新新页面，两个用户同一客户端键分别核销", async () => {
  const sends = controlledSync()
  const oldRefresh = vi.fn(async () => {})
  const newRefresh = vi.fn(async () => {})
  const a = await offlineEntry(1, 625)
  stop = startSyncLoop(1, client, oldRefresh)
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  const oldUpload = flushOutbox(1)
  visibility(false)
  stop()
  clearSyncMemory()
  clearAuthToken()
  const b = await offlineEntry(2, 1850)
  stop = startSyncLoop(2, client, newRefresh)
  visibility(true)
  await vi.waitFor(() => expect(sends).toHaveLength(2))
  for (const [i, id, amount] of [[0, a, 625], [1, b, 1850]] as const) {
    const { headers, operations } = sends[i]
    expect(headers.get("Authorization")).toBe("Bearer fixture-" + (i + 1))
    expect(headers.get("X-Expected-User")).toBe(String(i + 1))
    expect(headers.get("X-Book-ID")).toBe("main")
    expect(operations).toMatchObject([{ op_id: id, client_key: "same-local-key", payload: { amount_cents: amount } }])
  }
  sends[0].reply("applied")
  await oldUpload
  expect(getSyncStatus()).toMatchObject({ syncing: true, items: [{ op_id: b }] })
  expect(oldRefresh).not.toHaveBeenCalled()
  expect(newRefresh).not.toHaveBeenCalled()
  sends[1].reply("applied")
  await vi.waitFor(() => expect(newRefresh).toHaveBeenCalledOnce())
  expect(await listOutbox(buildScope(server(), 2))).toEqual([])
  expect(await listOutbox(buildScope(server(), 1))).toMatchObject([{ op_id: a, status: "pending" }])
  stop()
  clearSyncMemory()
  clearAuthToken()
  verifyPrincipal(1, undefined, true)
  setAuthToken("fixture-1-new")
  stop = startSyncLoop(1, client, oldRefresh)
  await vi.waitFor(() => expect(sends).toHaveLength(3))
  expect(sends[2].operations).toEqual(sends[0].operations)
  expect(sends[2].headers.get("Authorization")).toBe("Bearer fixture-1-new")
  sends[2].reply("duplicate_ignored")
  await vi.waitFor(() => expect(oldRefresh).toHaveBeenCalledOnce())
  expect(getSyncStatus().pendingCount).toBe(0)
  expect(await listOutbox(buildScope(server(), 1))).toEqual([])
})
