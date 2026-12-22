// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import * as dom from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { client, defaults, monthISO } from "@/core"
import * as boot from "@/lib/bootCache"
import { verifyPrincipal } from "@/platform/bookSession"
import { server, setAuthToken } from "@/platform/bridge"
import { loadPendingPayments } from "@/platform/nativePayments"
import { buildScope, listOutbox } from "@/platform/offlineStore"
import { clearSyncMemory, enqueueOutboxCreate } from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const device = vi.hoisted(() => {
  localStorage.server = "https://unlock.invalid"
  localStorage.bio = "on"
  return {
    authenticateBiometric: vi.fn(),
    syncWidgetBundle: vi.fn(async () => {}),
    setPendingNotificationScope: vi.fn(async (_args: { scope: string }) => {}),
    peekPendingNotifications: vi.fn(),
    ackPendingNotifications: vi.fn(async () => {}),
    listeners: new Set<(event: { isActive: boolean }) => void>(),
  }
})
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
  registerPlugin: (name: string) => name === "LedgerWidget" ? device : { setAppearance: async () => {} },
}))
vi.mock("@capacitor/app", () => ({
  App: {
    getLaunchUrl: async () => undefined,
    addListener: async (name: string, fn: (event: { isActive: boolean }) => void) => {
      if (name === "appStateChange") device.listeners.add(fn)
      return { remove: () => device.listeners.delete(fn) }
    },
  },
}))
vi.mock("react-dom/client", { spy: true })

let root: dom.Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  client.clear()
  clearSyncMemory()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("冷启动取消、验证不可用、重试成功，确认身份后才补传和接收后台支付提醒", { timeout: 15_000 }, async () => {
  stubOfflineDatabase()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(boot, "prefetchPrimaryRoutes").mockReturnValue(() => {})
  document.body.innerHTML = '<div id="root"></div>'
  history.replaceState(null, "", "#/settings?tab=account")
  const user = { id: 1, username: "test", display_name: "测试", created_at: "" }
  const status = { authenticated: true, initialized: true, user }
  verifyPrincipal(user.id)
  setAuthToken("fixture")
  boot.writeBootAuth(status)
  await enqueueOutboxCreate(1, "before-lock", { type: "expense", amount_cents: 625, account_id: 1, occurred_on: "2026-12-22" })
  clearSyncMemory()
  const scope = buildScope(server(), user.id)
  const payment = { hash: "notice-1", merchant: "测试门店", amount_cents: 1850, source: "com.tencent.mm", created_at: "2026-12-22T06:00:00Z" }
  device.peekPendingNotifications.mockResolvedValueOnce({ scope, items: [] }).mockResolvedValue({ scope, items: [payment] })
  let succeed!: () => void
  device.authenticateBiometric.mockResolvedValueOnce({ authenticated: false })
    .mockRejectedValueOnce(Error("生物识别不可用"))
    .mockImplementationOnce(() => new Promise(resolve => { succeed = () => resolve({ authenticated: true }) }))
  let verify!: () => void
  const uploads: unknown[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.split("/api/v1/")[1]
    if (path === "auth/status") return new Promise<Response>(resolve => { verify = () => resolve(Response.json(status)) })
    if (path === "auth/preferences") return Response.json(defaults)
    if (path.startsWith("widgets/bundle")) return Response.json({ month: monthISO(), today_expense_cents: 625 })
    if (init.method === "POST") {
      const { operations } = JSON.parse(String(init.body))
      uploads.push({ path, operations })
      return Response.json({ results: [{ op_id: operations[0].op_id, status: "applied" }] })
    }
    return Response.json({ items: [] })
  })
  vi.stubGlobal("fetch", fetch)
  await act(async () => { await import("@/main") })
  root = vi.mocked(dom.createRoot).mock.results.at(-1)!.value
  const retry = screen.getByRole<HTMLButtonElement>("button", { name: "生物识别解锁" })
  const password = screen.getByRole<HTMLButtonElement>("button", { name: "使用密码登录" })
  for (const attempt of [1, 2]) {
    await act(async () => { fireEvent.click(retry) })
    expect(device.authenticateBiometric).toHaveBeenCalledTimes(attempt)
    expect(screen.getByRole("button", { name: "生物识别解锁" })).toBe(retry)
    expect(retry.disabled || password.disabled).toBe(false)
  }
  fireEvent.click(retry)
  expect(retry.disabled && password.disabled).toBe(true)
  fireEvent.click(retry)
  window.dispatchEvent(new Event("online"))
  document.dispatchEvent(new Event("visibilitychange"))
  expect(device.authenticateBiometric).toHaveBeenCalledTimes(3)
  expect(fetch).not.toHaveBeenCalled()
  expect(device.syncWidgetBundle).toHaveBeenCalled()
  for (const call of device.syncWidgetBundle.mock.calls) expect(call).toEqual([{ json: "" }])
  expect(await listOutbox(scope)).toHaveLength(1)
  await act(async () => succeed())
  await waitFor(() => expect(verify).toBeTypeOf("function"))
  expect(uploads).toEqual([])
  expect(device.setPendingNotificationScope.mock.calls.every(([arg]) => arg.scope === "")).toBe(true)
  expect(device.peekPendingNotifications).not.toHaveBeenCalled()
  await act(async () => verify())
  await waitFor(() => expect(device.peekPendingNotifications).toHaveBeenCalledWith({ scope }))
  expect(device.setPendingNotificationScope).toHaveBeenLastCalledWith({ scope })
  await waitFor(() => expect(uploads).toMatchObject([{
    path: "transactions/sync", operations: [{ client_key: "before-lock", payload: { amount_cents: 625 } }],
  }]))
  await waitFor(async () => expect(await listOutbox(scope)).toEqual([]))
  const activate = (isActive: boolean) => act(async () => device.listeners.forEach(fn => fn({ isActive })))
  await activate(false)
  expect(device.peekPendingNotifications).toHaveBeenCalledOnce()
  await activate(true)
  expect(await screen.findByText("测试门店")).toBeTruthy()
  expect(loadPendingPayments(1)).toEqual([payment])
  expect(device.ackPendingNotifications).toHaveBeenCalledWith({ scope, hashes: [payment.hash] })
  expect(uploads).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "忽略支付通知" }))
  await activate(true)
  expect(screen.queryByText("测试门店")).toBeNull()
  expect(loadPendingPayments(1)).toEqual([])
  expect(uploads).toHaveLength(1)
})
