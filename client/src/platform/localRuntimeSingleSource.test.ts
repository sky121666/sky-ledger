// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import type { OutboxPayload } from "@/types/api"

const sampleBody: OutboxPayload = {
  type: "expense",
  amount_cents: 1850,
  account_id: 1,
  category_id: 2,
  occurred_on: "2026-12-27",
  remark: "咖啡",
}

function stubLocation(url: string) {
  const parsed = new URL(url)
  vi.stubGlobal("location", {
    href: parsed.href,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    host: parsed.host,
    origin: parsed.origin,
    reload: vi.fn(),
  })
}

async function bootMygoRuntime(platformName: "darwin" | "android" | "ios", remoteServer = "") {
  vi.resetModules()
  stubOfflineDatabase()
  if (remoteServer) localStorage.setItem("server", remoteServer)
  stubLocation("mygo://localhost/")
  vi.stubGlobal("mygo", {
    platform: platformName,
    call: vi.fn(async () => undefined),
    on: vi.fn(() => () => undefined),
  })
  vi.stubGlobal("__SKY_LOCAL_API__", "")

  const session = await import("./bookSession")
  const routes = await import("./offlineRoutes")
  const bridge = await import("./bridge")
  const bridgeState = await import("./bridgeState")
  const store = await import("./offlineStore")
  const queue = await import("./syncQueue")
  const { platform } = await import("./platformBridge")
  return { session, routes, bridge, bridgeState, store, queue, platform }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
})

describe("MyGo 本地核心单一真相源守卫 (Single-Source-of-Truth)", () => {
  it.each(["darwin", "android", "ios"] as const)(
    "%s 同源模式下旁路全部前端离线快照、叠加层与离线队列，直连同源 Go 核心",
    async (mygoPlat) => {
      const { session, routes, bridge, bridgeState, store, queue, platform } = await bootMygoRuntime(mygoPlat)
      expect(routes.isLocalGoRuntime()).toBe(true)
      expect(routes.isLocalLoopback()).toBe(true)
      expect(platform.isLocalCoreMode()).toBe(true)
      expect(routes.shouldCacheGet("transactions")).toBe(false)
      expect(routes.shouldCacheGet("auth/status")).toBe(false)

      session.verifyPrincipal(1, undefined, true)
      bridge.setAuthToken("mygo-local-token")
      bridge.setActiveSyncUser(1)
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
      expect(routes.networkUnavailable()).toBe(false)

      bridge.setOfflineState(true)
      expect(bridge.isOffline()).toBe(false)

      const qc = new QueryClient()
      const onApplied = vi.fn()
      const stop = queue.startSyncLoop(1, qc, onApplied)

      // 离线存储层与叠加层在本地 Go 模式下保持静默空操作
      const scope = store.buildScope(session.server(), 1)
      await store.putSnapshot(scope, "transactions", { items: [{ id: 99 }] })
      expect(await store.getSnapshot(scope, "transactions")).toBeUndefined()
      await store.putOutboxItem(scope, {
        op_id: "op_blocked",
        action: "create",
        status: "pending",
        created_at: "2026-12-27T00:00:00Z",
      })
      expect(await store.listOutbox(scope)).toEqual([])
      expect(await store.otherQueuedBooks()).toEqual([])

      bridgeState.setSnapshotOverlay(() => ({ hacked: true }))
      const raw = { items: [{ id: 1 }] }
      expect(bridgeState.applySnapshotOverlay("transactions", raw)).toBe(raw)

      // 禁止直接写入前端 outbox
      await expect(queue.enqueueOutboxCreate(1, "ck-1", sampleBody)).rejects.toThrow("本地核心模式")
      await expect(queue.enqueueOutboxUpdate(1, 10, sampleBody)).rejects.toThrow("本地核心模式")
      await expect(queue.enqueueOutboxDelete(1, 10)).rejects.toThrow("本地核心模式")
      expect(await queue.flushOutbox(1, onApplied)).toEqual({ applied: 0, conflicts: 0, failed: false })
      expect(onApplied).not.toHaveBeenCalled()

      // 交易保存与删除直连同源 Go 核心；即便抛 TypeError 也不落盘到前端离线队列或 localStorage
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/v1/transactions" && init?.method === "POST") {
          return Response.json({ id: 101, ...sampleBody })
        }
        if (url === "/api/v1/transactions/101" && init?.method === "DELETE") {
          return Response.json({ deleted: true })
        }
        return Response.json({ items: [] })
      })
      vi.stubGlobal("fetch", fetchMock)

      const saved = await queue.saveTransactionOfflineAware({
        user: 1,
        clientKey: "ck-save-1",
        body: sampleBody,
      })
      expect(saved).toMatchObject({ id: 101 })
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/transactions",
        expect.objectContaining({ method: "POST", credentials: "omit" }),
      )

      const delMsg = await queue.deleteTransactionOfflineAware(1, 101)
      expect(delMsg).toBe("已删除")
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/transactions/101",
        expect.objectContaining({ method: "DELETE", credentials: "omit" }),
      )

      // 若本地 Go 短暂返回网络异常，直接抛错而非静默进入前端离线队列
      vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch") }))
      await expect(queue.saveTransactionOfflineAware({
        user: 1,
        clientKey: "ck-fail-1",
        body: sampleBody,
      })).rejects.toThrow(TypeError)
      await expect(bridge.record(sampleBody, 1, "ck-legacy-1")).rejects.toThrow(TypeError)
      expect(await store.listOutbox(scope)).toEqual([])
      expect(Object.keys(localStorage).filter((k) => k.startsWith("ledger:"))).toEqual([])
      expect(bridge.isOffline()).toBe(false)

      stop()
      qc.clear()
    },
  )

  it("MyGo 显式直连远程服务器时退出 local-Go 守卫，保留远程离线缓存能力", async () => {
    const { routes, platform } = await bootMygoRuntime("darwin", "https://remote.example.com")
    expect(routes.isLocalGoRuntime()).toBe(false)
    expect(platform.isLocalCoreMode()).toBe(false)
    expect(routes.shouldCacheGet("transactions")).toBe(true)
  })
})
