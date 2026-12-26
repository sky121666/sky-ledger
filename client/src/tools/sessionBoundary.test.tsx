// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import * as dom from "react-dom/client"
import { toast } from "sonner"
import { client, defaults, notify } from "@/core"
import * as boot from "@/lib/bootCache"
import * as bridge from "@/platform/bridge"
import * as sync from "@/platform/syncQueue"
import * as payments from "@/platform/nativePayments"
import * as bookSession from "@/platform/bookSession"
import type { AuthStatus } from "@/types/api"

vi.mock("react-dom/client", { spy: true })

let root: dom.Root | undefined
const owner: AuthStatus = {
  initialized: true,
  authenticated: true,
  user: { id: 8, username: "test", display_name: "测试", created_at: "" },
  version: "2.2.0",
  schema_version: 11,
  jwt_secret_persistent: true,
  secure_transport: true,
}
const brand = { ...defaults, brand_title: "私人账本", brand_icon: "data:image/png;base64,ZmFrZQ==" }

afterEach(() => {
  act(() => root?.unmount())
  toast.dismiss()
  client.clear()
  bridge.setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

it("网络失败回到登录、退出和过期均清除旧身份的标题、图标与消息，保留其后的新消息，家庭成员不进入管理工具", async () => {
  document.body.innerHTML = '<div id="root"></div>'
  document.head.innerHTML = '<title>sky账本</title><link rel="icon" href="/default.svg" type="image/svg+xml">'
  history.replaceState(null, "", "#/settings?tab=account")
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
  const originalIcon = icon.href
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(sync, "startSyncLoop").mockReturnValue(() => {})
  vi.spyOn(boot, "prefetchPrimaryRoutes").mockReturnValue(() => {})
  vi.spyOn(payments, "listenPendingPayments").mockReturnValue(() => {})
  vi.spyOn(boot, "readBootAuth").mockReturnValue(owner)
  let rejectStatus!: (reason: Error) => void
  const status = new Promise((_, reject) => { rejectStatus = reject })
  const api = vi.spyOn(bridge, "api").mockImplementation(async (path) => {
    if (path === "auth/status") return status
    if (path === "auth/preferences") return brand
    return { items: [] }
  })
  async function checkPrivatePage() {
    await screen.findByRole("button", { name: "退出登录" })
    await waitFor(() => expect(document.title).toBe(brand.brand_title))
    expect(icon.href).toBe(brand.brand_icon)
    act(() => notify("旧账本的消息"))
    await screen.findByText("旧账本的消息")
  }
  function checkPublicPage(member = false) {
    expect(document.title).toBe(defaults.brand_title)
    expect(icon.href).toBe(originalIcon)
    expect(client.getQueryData(["preferences"])).toBeUndefined()
    if (!member) expect(client.getQueryData(["accounts"])).toBeUndefined()
    expect(screen.queryByText("旧账本的消息")).toBeNull()
    expect(toast.getToasts().some((item) => "title" in item && item.title === "旧账本的消息")).toBe(false)
  }
  await act(async () => { await import("@/main") })
  root = vi.mocked(dom.createRoot).mock.results[0].value
  await checkPrivatePage()
  await act(async () => rejectStatus(Error("无法连接测试服务器")))
  await screen.findByRole("button", { name: "重新连接" })
  checkPublicPage()
  await screen.findByText("无法连接测试服务器")
  act(() => { client.setQueryData(["status"], owner) })
  await checkPrivatePage()
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }))
  await screen.findByRole("button", { name: "登录" })
  checkPublicPage()
  expect(api).toHaveBeenCalledWith("auth/logout", "POST")
  const cleared = client.getQueryData<AuthStatus>(["status"])
  expect(cleared?.version).toBeUndefined()
  expect(cleared?.schema_version).toBeUndefined()
  expect(cleared?.jwt_secret_persistent).toBeUndefined()
  expect(cleared?.secure_transport).toBeUndefined()
  act(() => { client.setQueryData(["status"], owner) })
  await checkPrivatePage()
  act(() => {
    window.dispatchEvent(new Event("expired"))
    notify("会话已过期，请重新登录")
  })
  await screen.findByRole("button", { name: "登录" })
  checkPublicPage()
  await screen.findByText("会话已过期，请重新登录")
  act(() => { client.setQueryData(["status"], owner) })
  await checkPrivatePage()
  act(() => { client.setQueryData(["accounts"], { items: [{ id: 1, name: "旧账本账户" }] }) })
  const book = { id: "a".repeat(32), name: "共享账本", role: "viewer", kind: "family" } as const
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  vi.spyOn(bookSession, "currentBook").mockReturnValue(book)
  api.mockClear()
  act(() => { client.setQueryData(["status"], { ...owner, book }) })
  await screen.findByText(/你有只读权限/)
  checkPublicPage(true)
  expect(api).not.toHaveBeenCalledWith("auth/preferences")
  await waitFor(() => expect(client.getQueryData(["accounts"])).toEqual({ items: [] }))
  expect(screen.queryByText("旧账本账户")).toBeNull()
  expect(screen.queryByRole("navigation", { name: "主导航" })).toBeNull()
  expect(api.mock.calls.some(([request]) => request.startsWith("auth/devices"))).toBe(false)
}, 15000)
