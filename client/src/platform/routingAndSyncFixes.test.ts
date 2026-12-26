// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { bookScope, forgetPrincipal, verifyPrincipal } from "./bookSession"
import { send } from "./bookTransport"
import { clearAuthToken, server, setActiveSyncUser, setAuthToken, setOfflineState } from "./bridge"
import { pullSyncDelta, resetDeltaSyncState, writeDeltaCursor } from "./deltaSync"
import * as offlineRoutes from "./offlineRoutes"
import { listOutbox, resetMemoryOfflineStore } from "./offlineStore"
import { parseQuickUrl } from "./quickEntryBridge"
import { clearSyncMemory, deleteTransactionOfflineAware } from "./syncQueue"

const queryClient = new QueryClient()

beforeEach(() => {
  stubOfflineDatabase()
  queryClient.mount()
  resetDeltaSyncState()
  setOfflineState(false)
})

afterEach(() => {
  clearSyncMemory()
  clearAuthToken()
  setActiveSyncUser(0)
  setOfflineState(false)
  forgetPrincipal(true)
  resetDeltaSyncState()
  queryClient.unmount()
  queryClient.clear()
  resetMemoryOfflineStore()
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("sky_delta_cursor_v1:")) localStorage.removeItem(key)
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("parseQuickUrl 兼容尾斜杠与大小写，拒绝查询参数、锚点与多余路径", () => {
  expect(parseQuickUrl("skyledger://quick-add")).toBe("quick")
  expect(parseQuickUrl("skyledger://quick-add/")).toBe("quick")
  expect(parseQuickUrl("skyledger://ai-quick-entry")).toBe("ai")
  expect(parseQuickUrl("skyledger://ai-quick-entry/")).toBe("ai")
  expect(parseQuickUrl("SKYLEDGER://AI-QUICK-ENTRY/")).toBe("ai")
  expect(parseQuickUrl("skyledger://quick-add?amount_cents=123")).toBeNull()
  expect(parseQuickUrl("skyledger://quick-add/?source=widget")).toBeNull()
  expect(parseQuickUrl("skyledger://quick-add?")).toBeNull()
  expect(parseQuickUrl("skyledger://quick-add#frag")).toBeNull()
  expect(parseQuickUrl("skyledger://quick-add/extra")).toBeNull()
  expect(parseQuickUrl("skyledger://user@quick-add")).toBeNull()
  expect(parseQuickUrl("https://quick-add")).toBeNull()
  expect(parseQuickUrl("not a url")).toBeNull()
})

it("deltaSync 对齐后端全部 entity_type 映射键", async () => {
  verifyPrincipal(1, undefined, true)
  setAuthToken("tok")
  setActiveSyncUser(1)
  const scope = bookScope(server(), 1)
  writeDeltaCursor(scope, { book_epoch: "e1", last_seq: 1, updated_at: "2026-12-26T00:00:00Z" })
  const types = [
    "recurring_rules", "category_rules", "savings_goals",
    "lendings", "card_settings", "inventory_items", "share_plans",
  ]
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    book_epoch: "e1",
    next_seq: 8,
    has_more: false,
    changes: types.map((entity_type, i) => ({
      seq: i + 2, entity_type, entity_id: i + 1, client_key: `k${i}`,
      op: "upsert", payload: {}, updated_at: "2026-12-26T00:00:01Z", actor_device_id: "d1",
    })),
  })))

  const res = await pullSyncDelta(queryClient)
  expect(res.status).toBe("pulled")
  expect(res.domains).toEqual(["recurring", "rules", "goals", "liabilities", "inventory", "sharing"])
})

it("deleteTransactionOfflineAware 在请求期间会话变更时不写入离线队列", async () => {
  verifyPrincipal(1, undefined, true)
  setAuthToken("tok")
  setActiveSyncUser(1)
  const scope = bookScope(server(), 1)
  vi.stubGlobal("fetch", vi.fn(async () => {
    clearSyncMemory()
    throw new TypeError("Failed to fetch")
  }))
  await expect(deleteTransactionOfflineAware(1, 42)).rejects.toThrow(TypeError)
  expect(await listOutbox(scope)).toEqual([])
})

it("bookTransport 本地回环网络错误不置全局 offline 状态", async () => {
  verifyPrincipal(1, undefined, true)
  vi.spyOn(offlineRoutes, "isLocalLoopback").mockReturnValue(true)
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch") }))
  const offline = vi.fn()
  await expect(send(1, offline, "accounts", "GET")).rejects.toThrow(TypeError)
  expect(offline).not.toHaveBeenCalled()
})
