// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { onlineManager, QueryClient } from "@tanstack/react-query"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const client = new QueryClient()
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
let stop: (() => void) | undefined

afterEach(() => {
  stop?.()
  stop = undefined
  client.unmount()
  client.clear()
  onlineManager.setOnline(true)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.doUnmock("@capacitor/core")
  localStorage.clear()
  sessionStorage.clear()
})

async function background(platform: "ios" | "android" | "web" = "ios") {
  vi.resetModules()
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => platform !== "web", getPlatform: () => platform },
    registerPlugin: () => ({ setPendingNotificationScope: async () => {} }),
  }))
  localStorage.server = "https://resume.invalid"
  const database = stubOfflineDatabase()
  const session = await import("./bookSession")
  const bridge = await import("./bridge")
  const queue = await import("./syncQueue")
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
  const resume = () => {
    visible.mockReturnValue("visible")
    document.dispatchEvent(new Event("visibilitychange"))
  }
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    const [op] = JSON.parse(String(init.body)).operations
    return Response.json({ results: [{ op_id: op.op_id, status: "applied" }] })
  })
  vi.stubGlobal("fetch", send)
  client.mount()
  session.verifyPrincipal(1, undefined, true)
  bridge.setActiveSyncUser(1)
  window.dispatchEvent(new Event("offline"))
  bridge.setOfflineState(true)
  await queue.saveTransactionOfflineAware({
    user: 1, clientKey: "missed",
    body: { type: "expense", amount_cents: 625, occurred_on: "2026-12-22", account_id: 1 },
  })
  const refresh = vi.fn(async () => {})
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  stop = queue.startSyncLoop(1, client, refresh)
  await tick()
  expect(onlineManager.isOnline()).toBe(false)
  expect(queue.getSyncStatus().pendingCount).toBe(1)
  expect(send).not.toHaveBeenCalled()
  return { session, bridge, database, queue, online, resume, send, refresh }
}

it.each(["ios", "android"] as const)("%s 后台恢复网络但漏掉 online，回前台立即补传一次，迟到的事件不重传", async platform => {
  const { queue, online, resume, send, refresh } = await background(platform)
  const reconnect = vi.spyOn(client.getQueryCache(), "onOnline")
  online.mockReturnValue(true)
  resume()
  resume()
  await tick()
  const immediate = send.mock.calls.length
  await vi.advanceTimersByTimeAsync(61_000)
  const recovered = { posts: send.mock.calls.length, pending: queue.getSyncStatus().pendingCount, online: onlineManager.isOnline() }
  window.dispatchEvent(new Event("online"))
  await tick()
  expect(send).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledOnce()
  expect(reconnect).toHaveBeenCalledOnce()
  expect(queue.getSyncStatus()).toMatchObject({ pendingCount: 0, offline: false })
  expect(recovered).toEqual({ posts: 1, pending: 0, online: true })
  expect(immediate).toBe(1)
})

it("Web 仍等待 online 事件，不凭前台状态解除离线", async () => {
  const { online, resume, send } = await background("web")
  online.mockReturnValue(true)
  resume()
  await vi.advanceTimersByTimeAsync(61_000)
  expect(onlineManager.isOnline()).toBe(false)
  expect(send).not.toHaveBeenCalled()
  window.dispatchEvent(new Event("online"))
  await tick()
  expect(send).toHaveBeenCalledOnce()
})

it("后台、明确断网和同步循环已停止时不恢复网络", async () => {
  const { online, resume, send } = await background()
  online.mockReturnValue(true)
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(61_000)
  online.mockReturnValue(false)
  resume()
  await tick()
  stop?.()
  online.mockReturnValue(true)
  resume()
  await tick()
  expect(onlineManager.isOnline()).toBe(false)
  expect(send).not.toHaveBeenCalled()
})

it.each(["切换用户", "重新登录", "切换成员", "账本标记失效", "停用同步用户", "清理队列"] as const)("%s后旧循环的前台事件无效", async reason => {
  const { session, bridge, queue, online, resume, send } = await background()
  if (reason === "切换用户") session.verifyPrincipal(2, undefined, true)
  if (reason === "重新登录") session.verifyPrincipal(1, undefined, true)
  if (reason === "切换成员") session.verifyPrincipal(1, { id: "c".repeat(32), name: "家庭", kind: "family", role: "viewer" }, true)
  if (reason === "账本标记失效") localStorage.setItem("sky_book_native_v1:" + session.server(), "changed")
  if (reason === "停用同步用户") bridge.setActiveSyncUser(0)
  if (reason === "清理队列") queue.clearSyncMemory()
  online.mockReturnValue(true)
  resume()
  await tick()
  expect(onlineManager.isOnline()).toBe(false)
  expect(send).not.toHaveBeenCalled()
})

it("补传等待本机事务时切到同 ID 的家庭编辑成员，不把原账本的新增发给家庭账本", async () => {
  const { session, database, online, resume, send, refresh } = await background()
  const { buildScope, listOutbox } = await import("./offlineStore")
  const original = buildScope(session.server(), 1)
  const [item] = await listOutbox(original)
  database.failNext = "hold"
  online.mockReturnValue(true)
  resume()
  await tick()
  expect(database.resume).toBeTypeOf("function")
  session.verifyPrincipal(1, { id: "c".repeat(32), name: "家庭", kind: "family", role: "editor" }, true)
  database.resume?.()
  await tick()
  expect(send).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  expect(await listOutbox(original)).toMatchObject([{ op_id: item.op_id, status: "pending" }])
  expect(await listOutbox(buildScope(session.server(), 1))).toEqual([])
})
