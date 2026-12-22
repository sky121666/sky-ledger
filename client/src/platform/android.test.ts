// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const plugin = {
  requestLocalNetwork: vi.fn<() => Promise<{ granted: boolean }>>(),
  setAppearance: vi.fn<() => Promise<void>>(),
}
const fetcher = vi.fn(async () => Response.json({ status: "ok" }))

function pendingPrompt() {
  let resolve!: (response: { granted: boolean }) => void
  const promise = new Promise<{ granted: boolean }>(done => { resolve = done })
  return { promise, resolve }
}

function platform(name: string) {
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => name, isNativePlatform: () => name !== "web" },
    registerPlugin: (id: string) => id === "LedgerAndroid" ? plugin : {},
  }))
}

beforeEach(() => {
  platform("android")
  vi.stubGlobal("fetch", fetcher)
  plugin.requestLocalNetwork.mockResolvedValue({ granted: true })
  plugin.setAppearance.mockResolvedValue(undefined)
  document.documentElement.dataset.theme = "stone"
  document.documentElement.dataset.dark = "false"
})

afterEach(() => {
  vi.resetModules()
  vi.doUnmock("@capacitor/core")
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("applies the app's initial color, manual theme and light override without asking for LAN access", async () => {
  const { applyThemeDom } = await import("../lib/bootCache")
  expect(plugin.setAppearance).toHaveBeenLastCalledWith({ dark: false, theme: "stone" })
  applyThemeDom({ dark: true, theme: "zinc" })
  expect(plugin.setAppearance).toHaveBeenLastCalledWith({ dark: true, theme: "zinc" })
  applyThemeDom({ dark: false })
  expect(plugin.setAppearance).toHaveBeenLastCalledWith({ dark: false, theme: "zinc" })
  expect(plugin.requestLocalNetwork).not.toHaveBeenCalled()
})

it.each(["web", "ios"])("does not call the Android plugin on %s", async name => {
  platform(name)
  const { applyThemeDom } = await import("../lib/bootCache")
  const { probeServer } = await import("./serverConnect")
  applyThemeDom({ dark: true })
  await probeServer("10.0.0.2")
  expect(plugin.setAppearance).not.toHaveBeenCalled()
  expect(plugin.requestLocalNetwork).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledOnce()
})

it.each([
  "10.0.2.2:8088", "172.16.0.1", "172.31.255.255", "https://192.168.10.1", "169.254.1.1",
  "[fd00::7]", "[fc00::1]", "[fe80::a]", "[::ffff:192.168.1.2]", "https://LEDGER.local.:8080",
  "ledger.lan", "ledger.home.arpa",
])("gates the explicit LAN probe for %s and reports denial before fetch", async origin => {
  const { probeServer } = await import("./serverConnect")
  plugin.requestLocalNetwork.mockResolvedValue({ granted: false })
  await expect(probeServer(origin)).rejects.toThrow(/本地网络.*设置/)
  expect(plugin.requestLocalNetwork).toHaveBeenCalledOnce()
  expect(fetcher).not.toHaveBeenCalled()
})

it.each([
  "localhost", "127.0.0.1", "[::1]", "https://ledger.example", "10.0.0.1.example", "ledger.local.com",
  "172.15.0.1", "172.32.0.1", "192.169.1.1", "[2001:db8::1]", "[::ffff:8.8.8.8]", "8.8.8.8",
])("does not request nearby access for public or loopback host %s", async origin => {
  const { probeServer } = await import("./serverConnect")
  await probeServer(origin)
  expect(plugin.requestLocalNetwork).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledOnce()
})

it("starts the full six-second connection timeout after permission is granted", async () => {
  const { probeServer } = await import("./serverConnect")
  vi.useFakeTimers()
  const prompt = pendingPrompt()
  plugin.requestLocalNetwork.mockReturnValue(prompt.promise)
  vi.stubGlobal("fetch", vi.fn((_: string, { signal }: RequestInit) => new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason))
  })))
  const result = expect(probeServer("ledger.local")).rejects.toThrow(/超时/)
  await vi.advanceTimersByTimeAsync(15000)
  expect(fetch).not.toHaveBeenCalled()
  prompt.resolve({ granted: true })
  await vi.advanceTimersByTimeAsync(5999)
  expect(fetch).toHaveBeenCalledOnce()
  expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await result
})

it("a cancelled connection never starts a fetch after a late grant", async () => {
  const { probeServer } = await import("./serverConnect")
  const prompt = pendingPrompt()
  plugin.requestLocalNetwork.mockReturnValue(prompt.promise)
  const controller = new AbortController()
  const result = probeServer("10.0.2.2", controller.signal)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: "AbortError" })
  prompt.resolve({ granted: true })
  await prompt.promise
  await expect(probeServer("10.0.2.2", controller.signal)).rejects.toMatchObject({ name: "AbortError" })
  expect(plugin.requestLocalNetwork).toHaveBeenCalledOnce()
  expect(fetcher).not.toHaveBeenCalled()
})

it("rechecks permission for each new manual connection and stops on a bridge error", async () => {
  const { probeServer } = await import("./serverConnect")
  await probeServer("192.168.1.5")
  plugin.requestLocalNetwork.mockRejectedValueOnce(Error("Plugin unavailable"))
  await expect(probeServer("192.168.1.5")).rejects.toThrow(/本地网络/)
  expect(plugin.requestLocalNetwork).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledOnce()
})
