import { afterEach, expect, it, vi } from "vitest"
import { isQuickUrl, normalizeServerUrl, parseQuickUrl, probeServer } from "./platform/bridge"
import { listenPendingPayments, formatPendingPaymentText, localDateFromISO } from "./platform/nativePayments"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.doUnmock("@capacitor/core")
  vi.doUnmock("@capacitor/app")
  vi.resetModules()
})

it("normalizes bare hosts and keeps only the HTTPS origin", () => {
  expect(normalizeServerUrl(" 10.255.255.245:8088 ")).toBe("http://10.255.255.245:8088")
  expect(normalizeServerUrl("localhost:8080")).toBe("http://localhost:8080")
  expect(normalizeServerUrl("[::1]:8088")).toBe("http://[::1]:8088")
  expect(normalizeServerUrl("https://Ledger.example:443/a?q=1")).toBe("https://ledger.example")
})

it.each([
  "",
  "https:/ledger.example.com",
  "http:foo",
  "example.com:0",
  "http://10.255.255.245:0",
  "https://user:pass@example.org",
  "user@host:80",
  "javascript:alert(1)",
  "javascript:123",
  "ftp://example.org",
])(
  "rejects invalid server %s", (url) => expect(() => normalizeServerUrl(url)).toThrow(/地址/),
)

it("supports external AbortSignal cancellation without misreporting timeout", async () => {
  const external = new AbortController()
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit) => new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason))
  }))
  const pending = probeServer("host:8080", external.signal)
  external.abort()
  await expect(pending).rejects.toMatchObject({ name: "AbortError" })
})

it("probes health without credentials and ignores a forged origin", async () => {
  const info = { version: "2.0.0", initialized: false, db_driver: "postgres" }
  const fetcher = vi.fn().mockResolvedValue(Response.json({ ...info, status: "ok", origin: "https://other" }))
  vi.stubGlobal("fetch", fetcher)
  await expect(probeServer("host:8080")).resolves.toEqual({ origin: "http://host:8080", ...info })
  expect(fetcher).toHaveBeenCalledWith("http://host:8080/api/v1/health", expect.objectContaining({ credentials: "omit" }))
})

it("distinguishes HTTP, unhealthy and unreachable servers", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ status: "error" }))
    .mockRejectedValueOnce(new TypeError("fetch failed")))
  await expect(probeServer("host")).rejects.toThrow(/503/)
  await expect(probeServer("host")).rejects.toThrow(/健康检查/)
  await expect(probeServer("host")).rejects.toThrow(/无法连接/)
})

it("aborts after six seconds", async () => {
  vi.useFakeTimers()
  const abort = vi.fn()
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit) => new Promise((_, reject) => {
    signal?.addEventListener("abort", () => { abort(); reject(signal.reason) })
  }))
  const result = expect(probeServer("host")).rejects.toThrow(/超时/)
  await vi.advanceTimersByTimeAsync(5999)
  expect(abort).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(abort).toHaveBeenCalledOnce()
})

it.each([
  ["skyledger://quick-add", "quick"],
  ["skyledger://ai-quick-entry", "ai"],
  ["skyledger://quick-add?amount_cents=99", null],
  ["https://ai-quick-entry", null],
] as const)("routes only exact widget URLs %s", (url, mode) => {
  expect(parseQuickUrl(url)).toBe(mode)
  expect(isQuickUrl(url)).toBe(mode !== null)
})

it.each([[1, "0.01"], [3250, "32.50"], [10000, "100.00"], [Number.MAX_SAFE_INTEGER, "90071992547409.91"]] as const)(
  "formats %i cents exactly", (amount_cents, value) => {
    expect(formatPendingPaymentText({ merchant: "美团外卖", amount_cents })).toBe("美团外卖 " + value + "元")
  },
)

it("does not start a payment listener outside mobile", () => {
  const receive = vi.fn()
  expect(listenPendingPayments(7, receive)).toBeUndefined()
  expect(receive).not.toHaveBeenCalled()
})

it("preserves local date from created_at ISO string", () => {
  expect(localDateFromISO("2026-12-20")).toBe("2026-12-20")
  const d = new Date(2026, 11, 20, 23, 55, 0)
  expect(localDateFromISO(d.toISOString())).toBe("2026-12-20")
})

it("persists, deduplicates and removes notifications across reloads on mobile", async () => {
  const store = new Map<string, string>([["server", "http://host"]])
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
  const payment = { hash: "a", amount_cents: 1, merchant: "咖啡", source: "test", created_at: "2026-12-20T23:00:00Z" }
  const next = { ...payment, hash: "b" }
  const scope = "http://host:7"
  const peek = vi.fn().mockResolvedValueOnce({ scope, items: [payment, payment, null] })
    .mockResolvedValueOnce({ scope, items: [payment, next] }).mockRejectedValue(new Error("unimplemented"))
  const ack = vi.fn()
  const remove = vi.fn()
  let change!: (state: { isActive: boolean }) => void
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
    registerPlugin: () => ({ setPendingNotificationScope: vi.fn(), peekPendingNotifications: peek, ackPendingNotifications: ack }),
  }))
  vi.doMock("@capacitor/app", () => ({ App: { addListener: async (_: string, fn: typeof change) => {
    change = fn
    return { remove }
  } } }))
  const mod = await import("./platform/nativePayments")
  const session = await import("./platform/bookSession")
  session.verifyPrincipal(7)
  const receive = vi.fn()
  const stop = mod.listenPendingPayments(7, receive)
  await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith([payment]))
  expect(mod.loadPendingPayments(7)).toEqual([payment])
  change({ isActive: false })
  change({ isActive: true })
  await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith([payment, next]))
  expect(mod.removePendingPayment(7, "a")).toEqual([next])
  expect(ack).toHaveBeenLastCalledWith({ scope, hashes: ["a", "b"] })
  change({ isActive: true })
  await vi.waitFor(() => expect(peek).toHaveBeenCalledTimes(3))
  expect(mod.loadPendingPayments(7)).toEqual([next])
  stop?.()
  await Promise.resolve()
  expect(remove).toHaveBeenCalledOnce()
})
