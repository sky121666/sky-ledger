import { afterEach, expect, it, vi } from "vitest"

const host = "https://server-b.invalid"
const scope = host + ":1"
const key = "sky_pending_payments_v2:" + scope
const payment = { merchant: "测试商户", amount_cents: 1850, hash: "fixture",
  source: "fixture", created_at: "2026-12-20T00:00:00Z" }
const second = { ...payment, hash: "second" }
const tick = () => new Promise(resolve => setImmediate(resolve))

async function device() {
  const local = new Map<string, string>([["server", host]])
  const storage = {
    getItem: vi.fn((k: string) => local.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { local.set(k, v) }),
    removeItem: (k: string) => { local.delete(k) },
  }
  vi.stubGlobal("localStorage", storage)
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  const native = [payment]
  let active = ""
  const plugin = {
    drainPendingNotifications: vi.fn(async () => ({ items: native.splice(0) })),
    setPendingNotificationScope: vi.fn(async (args: { scope: string }) => { active = args.scope }),
    peekPendingNotifications: vi.fn(async (_args: { scope: string }): Promise<{scope?: string, items: unknown[]}> =>
      ({ scope: active, items: [...native] })),
    ackPendingNotifications: vi.fn(async (args: { scope: string; hashes: string[] }) => {
      if (active !== args.scope) throw Error("身份已变更")
      for (let i = native.length - 1; i >= 0; i--) {
        if (args.hashes.includes(native[i].hash)) native.splice(i, 1)
      }
    }),
  }
  let resume = () => {}
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" }, registerPlugin: () => plugin,
  }))
  vi.doMock("@capacitor/app", () => ({ App: {
    addListener: async (_: string, change: (event: { isActive: boolean }) => void) => {
      resume = () => change({ isActive: true })
      return { remove() {} }
    },
  } }))
  async function boot() {
    vi.resetModules()
    const auth = await import("./platform/bookSession")
    const bridge = await import("./platform/bridge")
    const pay = await import("./platform/nativePayments")
    return { ...auth, ...bridge, ...pay }
  }
  const app = await boot()
  app.verifyPrincipal(1)
  await tick()
  const show = vi.fn()
  return { ...app, plugin, storage, local, native, show, boot, resume: () => resume(), active: () => active }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.doUnmock("@capacitor/core")
  vi.doUnmock("@capacitor/app")
  vi.resetModules()
})

it.each([undefined, "https://server-a.invalid:1", host + ":2", host + ":book:child:owner:1"])(
  "拒收无归属或来自其他服务器、用户、账本的原生缓存 %s", async owner => {
    const d = await device()
    d.plugin.peekPendingNotifications.mockResolvedValue({ scope: owner, items: [payment] })
    d.listenPendingPayments(1, d.show)
    await tick()
    expect(d.show).toHaveBeenLastCalledWith([])
    expect(d.local.has(key)).toBe(false)
    expect(d.native).toEqual([payment])
    expect(d.plugin.ackPendingNotifications).not.toHaveBeenCalled()
  },
)

it.each(["配额不足", "读取失败", "缓存损坏"])("%s 时不确认原生记录，恢复后重放", async failure => {
  const d = await device()
  if (failure === "配额不足") d.storage.setItem.mockImplementationOnce(() => { throw Error(failure) })
  if (failure === "读取失败") d.storage.getItem.mockImplementation(k => {
    if (k === key) throw Error(failure)
    return d.local.get(k) ?? null
  })
  if (failure === "缓存损坏") d.local.set(key, "{")
  d.listenPendingPayments(1, d.show)
  await tick()
  expect(d.native).toEqual([payment])
  expect(d.plugin.ackPendingNotifications).not.toHaveBeenCalled()
  expect(d.show).toHaveBeenLastCalledWith([])
  d.storage.getItem.mockImplementation(k => d.local.get(k) ?? null)
  d.local.delete(key)
  d.resume()
  await tick()
  expect(d.show).toHaveBeenLastCalledWith([payment])
  expect(d.native).toEqual([])
})

it("只确认已持久化且有效的 hash，保留 peek 后并发新增的提醒", async () => {
  const d = await device()
  d.plugin.peekPendingNotifications.mockImplementationOnce(async () => {
    d.native.push(second)
    return { scope, items: [payment, payment, { ...second, amount_cents: -1 }, null] }
  })
  d.listenPendingPayments(1, d.show)
  await tick()
  expect(d.plugin.ackPendingNotifications).toHaveBeenCalledWith({ scope, hashes: [payment.hash] })
  expect(d.native).toEqual([second])
  expect(d.loadPendingPayments(1)).toEqual([payment])
  d.resume()
  await tick()
  expect(d.loadPendingPayments(1)).toEqual([payment, second])
  expect(d.native).toEqual([])
})

it("确认失败后用户忽略，重启重放只补确认，不复活提醒", async () => {
  const d = await device()
  d.plugin.ackPendingNotifications.mockRejectedValueOnce(Error("回执丢失"))
  const stop = d.listenPendingPayments(1, d.show)
  await tick()
  expect(d.show).toHaveBeenLastCalledWith([payment])
  expect(d.native).toEqual([payment])
  expect(d.removePendingPayment(1, payment.hash)).toEqual([])
  stop?.()
  const next = await d.boot()
  d.show.mockClear()
  next.listenPendingPayments(1, d.show)
  await tick()
  expect(d.plugin.ackPendingNotifications).toHaveBeenCalledTimes(2)
  expect(d.native).toEqual([])
  expect(d.show.mock.calls.flat(2)).toEqual([])
})

it("本地已满时保留新到的原生提醒，不挤掉旧待办", async () => {
  const d = await device()
  const full = Array.from({ length: 100 }, (_, i) => ({ ...payment, hash: String(i) }))
  d.local.set(key, JSON.stringify(full))
  d.listenPendingPayments(1, d.show)
  await tick()
  expect(d.loadPendingPayments(1)).toEqual(full)
  expect(d.native).toEqual([payment])
  d.removePendingPayment(1, "0")
  d.resume()
  await tick()
  expect(d.native).toEqual([])
  expect(d.loadPendingPayments(1)).toEqual([...full.slice(1), payment])
})

it.each(["切服", "切用户", "重新登录", "切账本", "退出登录", "停止监听"])(
  "%s 使迟到的 peek 失效", async reason => {
    const d = await device()
    let done!: () => void
    d.plugin.peekPendingNotifications.mockImplementationOnce(() =>
      new Promise(resolve => { done = () => resolve({ scope, items: [payment] }) }))
    const stop = d.listenPendingPayments(1, d.show)
    await tick()
    expect(d.active()).toBe(scope)
    if (reason === "切服") d.local.set("server", "https://server-c.invalid")
    if (reason === "切用户") d.verifyPrincipal(2, undefined, true)
    if (reason === "重新登录") d.verifyPrincipal(1, undefined, true)
    if (reason === "切账本") await d.stageBook({ id: "c".repeat(32), name: "子账本", role: "owner", kind: "work" }, 1)
    if (reason === "退出登录") d.clearAuthToken()
    if (reason === "停止监听") stop?.()
    done()
    await tick()
    expect(d.native).toEqual([payment])
    expect(d.local.has(key)).toBe(false)
    expect(d.plugin.ackPendingNotifications).not.toHaveBeenCalled()
    if (["切用户", "切账本", "退出登录", "重新登录"].includes(reason)) expect(d.active()).toBe("")
  },
)

it("拒绝成员、无身份和与已验证身份不匹配的监听", async () => {
  const d = await device()
  d.listenPendingPayments(2, d.show)
  d.clearAuthToken()
  d.listenPendingPayments(1, d.show)
  d.verifyPrincipal(1, { id: "c".repeat(32), name: "家庭", role: "editor", kind: "family" }, true)
  d.listenPendingPayments(1, d.show)
  await tick()
  expect(d.show).not.toHaveBeenCalled()
  expect(d.active()).toBe("")
  expect(d.plugin.peekPendingNotifications).not.toHaveBeenCalled()
})

it.each(["切服", "切账本"])("%s 解绑失败重试一次，仍失败时中止切换", async reason => {
  const d = await device()
  vi.stubGlobal("location", { reload: vi.fn() })
  d.listenPendingPayments(1, d.show)
  await tick()
  const bind = d.plugin.setPendingNotificationScope.mockClear().mockRejectedValue(Error("解绑失败"))
  const switchSession = () => reason === "切服" ? d.connect("https://server-c.invalid") :
    d.stageBook({ id: "c".repeat(32), name: "子账本", role: "owner", kind: "work" }, 1)
  await expect(switchSession()).rejects.toThrow("支付提醒")
  expect(bind).toHaveBeenCalledTimes(2)
  expect(d.local.get("server")).toBe(host)
  expect(d.principalId()).toBe(1)
  expect(d.sessionCurrent()).toBe(true)
  expect(sessionStorage.setItem).not.toHaveBeenCalled()
  expect(location.reload).not.toHaveBeenCalled()
})

it("强制退出不被原生解绑失败阻断，也不会无限重试", async () => {
  const d = await device()
  d.listenPendingPayments(1, d.show)
  await tick()
  const bind = d.plugin.setPendingNotificationScope.mockClear().mockRejectedValue(Error("解绑失败"))
  d.clearAuthToken()
  expect(d.principalId()).toBe(0)
  await tick()
  expect(bind).toHaveBeenCalledTimes(2)
  expect(d.loadPendingPayments(1)).toEqual([])
})

it("旧身份绑定延迟完成后先解绑，新用户再绑定", async () => {
  const d = await device()
  let done!: () => void
  const bind = d.plugin.setPendingNotificationScope.mockClear().mockImplementationOnce(() =>
    new Promise(resolve => { done = resolve }))
  d.listenPendingPayments(1, d.show)
  await tick()
  d.verifyPrincipal(2, undefined, true)
  d.listenPendingPayments(2, d.show)
  await tick()
  expect(bind).toHaveBeenCalledTimes(1)
  done()
  await tick()
  expect(bind.mock.calls.map(([args]) => args.scope)).toEqual([scope, "", host + ":2"])
  expect(d.plugin.peekPendingNotifications).toHaveBeenCalledTimes(1)
  expect(d.plugin.peekPendingNotifications).toHaveBeenCalledWith({ scope: host + ":2" })
})
