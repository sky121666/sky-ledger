// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const status = { initialized: true, authenticated: true, user: { id: 1 } }
const family = { id: "c".repeat(32), name: "家庭", kind: "family", role: "owner" } as const
const body = { account_id: 1, type: "expense", occurred_on: "2026-01-01", amount_cents: 625 } as const

async function boot() {
  vi.resetModules()
  const session = await import("@/platform/bookSession")
  const bridge = await import("@/platform/bridge")
  const store = await import("@/platform/offlineStore")
  const queue = await import("@/platform/syncQueue")
  return { ...session, ...bridge, ...store, ...queue }
}

beforeEach(() => {
  stubOfflineDatabase()
  vi.stubGlobal("location", { reload: vi.fn() })
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.doUnmock("@capacitor/core")
})

const work = { ...family, name: "工作", kind: "work" } as const
const host = "https://one.invalid"
async function selectWork(platform: string) {
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform },
    registerPlugin: () => ({ setPendingNotificationScope: async () => {} }),
  }))
  localStorage.setItem("server", host)
  const app = await boot()
  app.verifyPrincipal(1)
  app.setAuthToken("owner")
  await app.stageBook(work, 1)
  return boot()
}

it.each(["android", "ios"])("%s 冷启动恢复原生工作账本，重连只发送本账本的 625 分待传操作", async platform => {
  const original = await selectWork(platform)
  expect(original.currentBook()).toEqual(work)
  original.setActiveSyncUser(1)
  await original.putSnapshot(original.buildScope(host, "auth"), "auth/status", status)
  await original.putSnapshot(original.buildScope(host, 1), "accounts", {
    items: [{ id: 1, type: "cash", balance_cents: 5000 }],
    net_worth: { total_assets_cents: 5000, net_assets_cents: 5000, total_liabilities_cents: 0 },
  })
  await original.enqueueOutboxCreate(1, "work-625", body)
  await original.putOutboxItem(host + ":1", { op_id: "main", status: "pending", action: "create", created_at: "2026-01-02" })
  sessionStorage.clear()
  const cold = await boot()
  expect(cold.currentBook()).toEqual(work)
  const fetch = vi.fn().mockRejectedValue(new TypeError("offline"))
  vi.stubGlobal("fetch", fetch)
  const { client } = await import("@/core")
  client.mount()
  window.dispatchEvent(new Event("offline"))
  expect((await client.fetchQuery({ queryKey: ["status"], queryFn: () => cold.api("auth/status") })).user.id).toBe(1)
  const sent = vi.fn(async (_url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("X-Book-ID")).toBe(work.id)
    const { operations } = JSON.parse(String(init.body))
    expect(operations).toMatchObject([{ client_key: "work-625" }])
    return Response.json({ results: [{ op_id: operations[0].op_id, status: "applied" }] })
  })
  const stop = cold.startSyncLoop(1, client, vi.fn())
  try {
    await vi.waitFor(() => expect(cold.getSyncStatus().items).toMatchObject([{ client_key: "work-625", payload: { amount_cents: 625 } }]))
    expect(await cold.api("accounts")).toMatchObject({ items: [{ balance_cents: 4375 }], net_worth: { net_assets_cents: 4375 } })
    expect(fetch).not.toHaveBeenCalled()
    vi.stubGlobal("fetch", sent)
    window.dispatchEvent(new Event("online"))
    await vi.waitFor(() => expect(cold.getSyncStatus().pendingCount).toBe(0))
    expect(sent).toHaveBeenCalledOnce()
    expect(await cold.listOutbox(host + ":1")).toHaveLength(1)
  } finally {
    stop()
    window.dispatchEvent(new Event("online"))
    client.unmount()
    client.clear()
  }
})

it.each(["角色", "账本", "服务器"] as const)("损坏的原生账本绑定不能恢复或沿用旧页面写入 · %s", async reason => {
  const old = await selectWork("ios")
  const key = "sky_book_native_v1:" + host
  const row = JSON.parse(localStorage.getItem(key)!)
  if (reason === "角色") row.book.role = "viewer"
  if (reason === "账本") row.book.id = "d".repeat(32)
  if (reason === "服务器") row.scope = row.scope.replace(host, "https://two.invalid")
  localStorage.setItem(key, JSON.stringify(row))
  await expect(old.enqueueOutboxCreate(1, "late", body)).rejects.toThrow("已切换")
  expect((await boot()).isPrimaryBook()).toBe(true)
})

it("主账本能发现旧版与当前子账本队列，去重并隔离成员", async () => {
  const child = await selectWork("ios")
  await child.enqueueOutboxCreate(1, "work-625", body)
  localStorage.setItem(child.legacyPrefix(host, 1) + "other", JSON.stringify(body))
  await child.stageBook({ id: "main", name: "主账本", kind: "personal", role: "owner" }, 1)
  const owner = await boot()
  expect(owner.isPrimaryBook()).toBe(true)
  expect(await owner.otherQueuedBooks()).toEqual([work.id])
  owner.verifyPrincipal(1, { ...family, role: "editor" }, true)
  expect(await owner.otherQueuedBooks()).toEqual([])
  const { client } = await import("@/core")
  expect(client.getQueryDefaults(["accounts"]).networkMode).toBeUndefined()
})

it.each(["换用户", "nonce失效", "成员", "退出", "切服"] as const)("原生选择失效时丢弃旧工作账本 · %s", async reason => {
  const active = await selectWork("ios")
  sessionStorage.clear()
  const key = "sky_book_session_v1:" + host
  const marker = JSON.parse(localStorage.getItem(key)!)
  if (reason === "换用户") localStorage.setItem(key, JSON.stringify({ ...marker, id: 2 }))
  if (reason === "nonce失效") localStorage.setItem(key, JSON.stringify({ ...marker, nonce: "different" }))
  if (reason === "成员") active.verifyPrincipal(1, { ...family, role: "editor" }, true)
  if (reason === "退出") active.clearAuthToken()
  if (reason === "切服") await active.connect("https://two.invalid")
  expect((await boot()).currentBook().id).toBe("main")
  if (reason === "成员" || reason === "退出" || reason === "切服") {
    expect(JSON.stringify(localStorage)).not.toContain(work.id)
  }
})
