// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { defaultPreferences } from "@/lib/utils"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const user = { id: 1, username: "test", display_name: "测试", created_at: "2026-01-01" }
const status = { initialized: true, authenticated: true, user }
const family = { id: "c".repeat(32), name: "家庭", kind: "family", role: "owner" } as const
const body = { account_id: 1, type: "expense", occurred_on: "2026-01-01", amount_cents: 1590 } as const

async function tab() {
  vi.resetModules()
  const session = await import("@/platform/bookSession")
  const bridge = await import("@/platform/bridge")
  const store = await import("@/platform/offlineStore")
  const queue = await import("@/platform/syncQueue")
  const boot = await import("@/lib/bootCache")
  const legacy = await import("@/platform/syncOutbox")
  const pay = await import("@/platform/nativePayments")
  return { ...session, ...bridge, ...store, ...queue, ...boot, ...legacy, ...pay }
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

it("同编号同路径跨标签页保持各自的账本、偏好、支付提醒和离线队列，旧文档延迟写被拒绝", async () => {
  const owner = await tab()
  owner.verifyPrincipal(1)
  owner.setActiveSyncUser(1)
  const switching = await tab()
  switching.stageBook(family, 1)
  const child = await tab()
  child.setActiveSyncUser(1)
  expect(owner.buildScope("", 1)).toBe("web:1")
  expect(child.buildScope("", 1)).not.toBe(owner.buildScope("", 1))
  expect(child.buildScope("https://a.invalid", 1)).not.toBe(child.buildScope("https://b.invalid", 1))
  expect(child.buildScope("", "auth")).not.toBe(owner.buildScope("", "auth"))

  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    expect(headers.get("X-Expected-User")).toBe("1")
    return Response.json({ items: [{ id: 1, name: headers.get("X-Book-ID") }] })
  })
  vi.stubGlobal("fetch", fetch)
  await expect(switching.api("transactions", "POST", body)).rejects.toThrow("已切换")
  expect(fetch).not.toHaveBeenCalled()
  const path = "transactions?page=1"
  expect((await owner.api(path)).items[0].name).toBe("main")
  expect((await child.api(path)).items[0].name).toBe(family.id)
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("disconnected")))
  expect((await owner.api(path)).items[0].name).toBe("main")
  expect((await child.api(path)).items[0].name).toBe(family.id)
  owner.writeBootAuth(status)
  owner.writeBootPrefs({ ...defaultPreferences, brand_title: "个人账本" })
  expect(child.readBootAuth()).toBeUndefined()
  expect(child.readBootPrefs()).toBeUndefined()
  child.writeBootPrefs({ ...defaultPreferences, brand_title: "家庭账本" })
  expect(owner.readBootPrefs()?.brand_title).toBe("个人账本")
  child.appendPendingPayments(1, [{ hash: "test", amount_cents: 123, merchant: "商户", source: "test", created_at: "2026-01-01" }])
  expect(owner.loadPendingPayments(1)).toEqual([])

  localStorage.setItem("ledger::1:old", JSON.stringify(body))
  await child.migrateLegacyLocalStorage("", 1, child.buildScope("", 1))
  expect(await child.hydrateOutbox(1)).toEqual([])
  expect(localStorage.getItem("ledger::1:old")).toBeTruthy()
  await owner.migrateLegacyLocalStorage("", 1, owner.buildScope("", 1))
  await child.enqueueOutboxCreate(1, "child", body)
  expect((await owner.hydrateOutbox(1)).map(x => x.client_key)).toEqual(["old"])
  expect((await child.hydrateOutbox(1)).map(x => x.client_key)).toEqual(["child"])
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    expect(init.headers.get("X-Book-ID")).toBe(family.id)
    const { operations } = JSON.parse(init.body)
    expect(operations.map((x: { client_key: string }) => x.client_key)).toEqual(["child"])
    return Response.json({ results: [{ op_id: operations[0].op_id, status: "applied", transaction: { id: 1, ...body } }] })
  }))
  expect((await child.flushOutbox(1)).applied).toBe(1)
  expect((await owner.hydrateOutbox(1)).map(x => x.client_key)).toEqual(["old"])
})

it("登录探针和兑换不携带旧身份头，新身份即使同编号也不能恢复拥有者缓存、落盘或重放", async () => {
  const app = await tab()
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(status))
  vi.stubGlobal("fetch", fetch)
  await app.api("auth/status")
  app.writeBootAuth(status)
  const old = app.buildScope("", 1)
  await app.putSnapshot(old, "accounts", { private: true })
  app.clearAuthToken()
  const book = { ...family, role: "viewer" }
  fetch.mockResolvedValueOnce(Response.json({ user, book, token: "member-token" }))
  await app.api("books/join", "POST", { code: "invitation" })
  for (const [, init] of fetch.mock.calls) {
    for (const h of ["X-Book-ID", "X-Expected-User", "Authorization"]) expect(new Headers(init.headers).has(h)).toBe(false)
  }
  expect(app.buildScope("", 1)).not.toBe(old)
  expect(app.readBootAuth()).toBeUndefined()
  for (const [path, method] of [["transactions", "POST"], ["transactions/1", "PUT"], ["books/members", "GET"], ["auth/preferences", "PUT"]]) {
    await expect(app.api(path, method, {})).rejects.toThrow("无此操作权限")
  }
  await expect(app.enqueueOutboxCreate(1, "editor", body)).rejects.toThrow("联网记账")
  expect(fetch).toHaveBeenCalledTimes(2)
  await app.api("accounts")
  expect(await app.getSnapshot(app.buildScope("", 1), "accounts")).toBeUndefined()
  fetch.mockRejectedValueOnce(new TypeError("offline"))
  await expect(app.api("accounts")).rejects.toThrow("离线")
  expect(JSON.stringify(localStorage)).not.toContain("member-token")
})

it("旧页对新登录、迟到的 401、下载正文和断网入队均失效", async () => {
  const old = await tab()
  old.verifyPrincipal(1)
  old.setActiveSyncUser(1)
  const expired = vi.fn()
  window.addEventListener("expired", expired)
  let resume!: (res: Response) => void
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ file: 1 }))
    .mockImplementationOnce(() => new Promise(resolve => { resume = resolve }))
  vi.stubGlobal("fetch", fetch)
  const response = await old.request("files/1")
  const late = old.api("accounts")
  const next = await tab()
  next.verifyPrincipal(1, { ...family, role: "editor" }, true)
  resume(Response.json({}, { status: 401 }))
  await expect(late).rejects.toThrow("已切换")
  await expect(response.json()).rejects.toThrow("已切换")
  await expect(old.enqueueOutboxCreate(1, "stale", body)).rejects.toThrow("已切换")
  await expect(old.api("transactions", "POST", body)).rejects.toThrow("已切换")
  expect(expired).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(2)
  window.removeEventListener("expired", expired)
})

it("Blob 上传保留原始文件和类型，不允许附加头覆盖账本和成员", async () => {
  const app = await tab()
  app.verifyPrincipal(1)
  app.setActiveSyncUser(1)
  const file = new Blob(["test"], { type: "image/png" })
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ok: true }))
  vi.stubGlobal("fetch", fetch)
  await app.request("transactions/1/files", "POST", file, "id-key", {
    "Content-Type": file.type, "x-book-id": "fake", "X-Expected-User": "7", Authorization: "other",
  })
  const init = fetch.mock.calls[0][1]
  expect(init.body).toBe(file)
  expect(init.headers.get("Content-Type")).toBe(file.type)
  expect(init.headers.get("X-Book-ID")).toBe("main")
  expect(init.headers.get("X-Expected-User")).toBe("1")
  expect(init.headers.get("Authorization")).toBeNull()
})

it("敏感端点不会写快照，也不能离线复用早期存入的副本", async () => {
  const app = await tab()
  app.verifyPrincipal(1)
  app.setActiveSyncUser(1)
  for (const path of [
    "books", "books/members", "transactions/1/history?page=1", "transactions/trash?page=2",
    "backup/remote/config", "backup/export", "auth/devices", "transactions/1/files", "ai/providers",
  ]) {
    const scope = app.buildScope("", 1)
    await app.putSnapshot(scope, path, { stale: true })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ fresh: true })).mockRejectedValueOnce(new TypeError()))
    expect(await app.api(path)).toEqual({ fresh: true })
    expect(await app.getSnapshot(scope, path)).toEqual({ stale: true })
    await expect(app.api(path)).rejects.toThrow("离线")
  }
})

it("原生登录令牌随服务器和身份分开保存，不能带到另一台服务器", async () => {
  vi.doMock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: vi.fn() }))
  localStorage.setItem("server", "https://one.invalid")
  const first = await tab()
  first.verifyPrincipal(1)
  first.setAuthToken("one")
  expect(first.getAuthToken()).toBe("one")
  localStorage.setItem("server", "https://two.invalid")
  const next = await tab()
  next.verifyPrincipal(1)
  expect(next.getAuthToken()).toBeNull()
  expect(first.getAuthToken()).toBeNull()
  await expect(first.api("accounts")).rejects.toThrow("已切换")
})

it("浏览器新标签页不恢复原标签页的子账本", async () => {
  const web = await tab()
  web.verifyPrincipal(1)
  await web.stageBook(family, 1)
  expect((await tab()).currentBook()).toEqual(family)
  sessionStorage.clear()
  expect((await tab()).isPrimaryBook()).toBe(true)
  expect(JSON.stringify(localStorage)).not.toContain(family.id)
})
