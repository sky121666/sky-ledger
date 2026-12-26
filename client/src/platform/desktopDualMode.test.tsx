// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const local = "http://127.0.0.1:54123"
const remote = "https://ledger.test"

async function desktop(server = "") {
  vi.resetModules()
  if (server) localStorage.setItem("server", server)
  const stop = vi.fn()
  const call = vi.fn(async () => undefined)
  const on = vi.fn((_event: string, _fn: (payload: unknown) => void) => stop)
  vi.stubGlobal("mygo", { platform: "darwin", call, on })
  vi.stubGlobal("__SKY_LOCAL_API__", local)
  const session = await import("./bookSession")
  const bridge = await import("./bridge")
  return { session, bridge, call, on, stop }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

it("本机模式在断网时仍访问 SQLite 服务，端口变化不影响令牌", async () => {
  const { session, bridge } = await desktop()
  expect(session.server()).toBe("")
  expect(session.apiOrigin()).toBe(local)
  expect(session.serverReady()).toBe(true)
  session.verifyPrincipal(1)
  bridge.setAuthToken("local-test")
  const fetch = vi.fn(async () => new Response("{}"))
  vi.stubGlobal("fetch", fetch)
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  await bridge.request("auth/status")
  expect(fetch).toHaveBeenCalledWith(local + "/api/v1/auth/status", expect.anything())
  window.__SKY_LOCAL_API__ = "http://127.0.0.1:54124"
  expect(session.apiOrigin()).toBe(window.__SKY_LOCAL_API__)
  expect(bridge.getAuthToken()).toBe("local-test")
})

it("MyGo 接收主账本小组件并派发普通和 AI 快记", async () => {
  const { session, bridge, call, on, stop } = await desktop()
  const { monthISO } = await import("@/core")
  session.verifyPrincipal(1)
  bridge.setActiveSyncUser(1)
  const bundle = { month: monthISO(), today_expense_cents: 2680 }
  await bridge.syncWidgetBundle(bundle)
  expect(call).toHaveBeenCalledWith("Desktop.SyncWidgetBundle", JSON.stringify(bundle))
  const quick = vi.fn()
  const unsubscribe = bridge.onQuick(quick)
  expect(on).toHaveBeenCalledWith("ledger:quick-add", expect.any(Function))
  const emit = on.mock.calls[0][1]
  emit("quick")
  emit("ai")
  expect(quick.mock.calls).toEqual([["quick"], ["ai"]])
  unsubscribe?.()
  expect(stop).toHaveBeenCalledOnce()
})

it("本机连接显示离线标记，不显示回切按钮", async () => {
  await desktop()
  const { ConnectionForm } = await import("@/features/identity/LockCard")
  render(<ConnectionForm />)
  expect(screen.getByText("本机独立账本 · 离线可用")).toBeTruthy()
  expect(screen.queryByText("切换回本机独立账本")).toBeNull()
})

it("远程服务器优先，有未完成草稿时阻止切换回本机", async () => {
  const { session } = await desktop(remote)
  expect(session.apiOrigin()).toBe(remote)
  const { ConnectionForm } = await import("@/features/identity/LockCard")
  render(<><ConnectionForm /><div data-slot="dialog-content" /></>)
  expect(screen.getByText("直连自建服务器")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "切换回本机独立账本" }))
  expect((await screen.findByRole("alert")).textContent).toContain("请先完成账本草稿")
  expect(localStorage.getItem("server")).toBe(remote)
})

it("切回本机前清除远程身份、引导缓存和小组件", async () => {
  const { session, bridge, call } = await desktop(remote)
  const reload = vi.fn()
  vi.stubGlobal("location", { reload })
  session.verifyPrincipal(7)
  bridge.setAuthToken("remote-test")
  localStorage.setItem("sky_auth_v2", "auth")
  localStorage.setItem("sky_prefs_v2", "prefs")
  await bridge.connectLocal()
  expect(session.principalId()).toBe(0)
  for (const key of ["server", "sky_auth_v2", "sky_prefs_v2", `sky_native_token_v3:${remote}:owner:7`]) {
    expect(localStorage.getItem(key)).toBeNull()
  }
  expect(call).toHaveBeenCalledWith("Desktop.SyncWidgetBundle", "")
  expect(reload).toHaveBeenCalledOnce()
})

it("本机端口改变后仍恢复上次选中的账本", async () => {
  const { session } = await desktop()
  session.verifyPrincipal(1)
  const book = { ...session.currentBook(), id: "a".repeat(32), name: "旅行" }
  await session.stageBook(book, 1)
  vi.resetModules()
  window.__SKY_LOCAL_API__ = "http://127.0.0.1:54124"
  const restored = await import("./bookSession")
  expect(restored.currentBook()).toEqual(book)
})

it.each([true, false])("Macintosh 上 AuthTray 拖动区仅在桌面模式显示 (desktop=%s)", async (isDesktop) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh)")
  if (isDesktop) await desktop()
  else vi.resetModules()
  // 通过公开的锁屏入口渲染 AuthTray。
  const { LockScreen } = await import("@/features/identity")
  const { TipProvider } = await import("@/components/ui")
  const { container } = render(<TipProvider><LockScreen onUnlock={vi.fn()} onFallback={vi.fn()} /></TipProvider>)
  expect(Boolean(container.querySelector('[data-slot="macos-drag-strip"]'))).toBe(isDesktop)
})

it("设置页可替换连接表单分隔线并保留离线标记", async () => {
  await desktop()
  const { Connection } = await import("@/features/identity")
  render(<Connection className="border-b py-4" />)
  const form = screen.getByText("本机独立账本 · 离线可用").closest("form")
  expect(form?.className).toBe("grid gap-3 border-b py-4")
})

it("MyGo 同步实际明暗与偏好模式，忽略重复值并兼容旧壳", async () => {
  const { call } = await desktop()
  const { syncNativeAppearance } = await import("./appearance")
  await syncNativeAppearance({ mode: "system", dark: true })
  await syncNativeAppearance({ mode: "system", dark: true, theme: "unknown" })
  await syncNativeAppearance({ dark: true })
  expect(call.mock.calls).toEqual([
    ["Desktop.SetAppearance", "system", true, "stone"],
    ["Desktop.SetAppearance", "dark", true, "stone"],
  ])
  call.mockRejectedValueOnce(new Error("unsupported"))
  await expect(syncNativeAppearance({ dark: false })).resolves.toBeUndefined()
})

it.each([["ios", "LedgerWidget"], ["android", "LedgerAndroid"]])("%s 同步外观并去重", async (platform, id) => {
  vi.resetModules()
  const setAppearance = vi.fn(async () => {})
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => platform },
    registerPlugin: (name: string) => name === id ? { setAppearance } : {},
  }))
  try {
    const { syncNativeAppearance } = await import("./appearance")
    setAppearance.mockClear()
    const prefs = { mode: "system", dark: true, theme: "zinc" } as const
    await syncNativeAppearance(prefs)
    await syncNativeAppearance({ ...prefs })
    await syncNativeAppearance({ ...prefs, dark: false })
    expect(setAppearance.mock.calls).toEqual([[prefs], [{ ...prefs, dark: false }]])
  } finally {
    vi.doUnmock("@capacitor/core")
    vi.resetModules()
  }
})

it("MyGo 零端口同源模式下显示本机徽章并支持从远程切换回本机独立账本", async () => {
  vi.resetModules()
  localStorage.setItem("server", remote)
  const reload = vi.fn()
  vi.stubGlobal("location", { protocol: "mygo:", hostname: "localhost", host: "localhost", origin: "mygo://localhost", href: "mygo://localhost/", reload })
  vi.stubGlobal("mygo", { platform: "darwin", call: vi.fn(async () => undefined), on: vi.fn(() => () => undefined) })
  vi.stubGlobal("__SKY_LOCAL_API__", "")
  const { ConnectionForm } = await import("@/features/identity/LockCard")
  render(<ConnectionForm />)
  expect(screen.getByText("直连自建服务器")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "切换回本机独立账本" }))
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(localStorage.getItem("server")).toBeNull()
})
