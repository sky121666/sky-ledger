import type { ReactNode } from "react"
import * as dom from "react-dom/client"
import { cleanup } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest"
import { client, defaults, monthISO } from "@/core"
import * as boot from "@/lib/bootCache"
import * as sync from "@/platform/syncQueue"
import { clearAuthToken, setActiveSyncUser } from "@/platform/bridge"

const ios = vi.hoisted(() => {
  localStorage.server = "https://ledger.test"
  return {
    getLaunchUrl: vi.fn(),
    syncWidgetBundle: vi.fn(),
    listeners: new Set<(event: { url: string }) => void>(),
  }
})
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
  registerPlugin: () => ios,
}))
vi.mock("@capacitor/app", () => ({
  App: {
    getLaunchUrl: ios.getLaunchUrl,
    addListener: async (name: string, fn: (event: { url: string }) => void) => {
      if (name === "appUrlOpen") ios.listeners.add(fn)
      return { remove: () => ios.listeners.delete(fn) }
    },
  },
}))
vi.mock("react-dom/client", { spy: true })
vi.mock("@/features/ledger", async original => {
  const Quick = ({ initialAiOpen, close }: { initialAiOpen: boolean; close: () => void }) =>
    <button onClick={close}>{initialAiOpen ? "关闭 AI 快记" : "关闭普通快记"}</button>
  return { ...await original<typeof import("@/features/ledger")>(), Quick, LazyQuick: Quick }
})

let app: ReactNode
const session = { authenticated: true }
const user = { id: 1, username: "test", display_name: "测试", created_at: "" }

beforeAll(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.mocked(dom.createRoot).mockReturnValueOnce({ render: tree => { app = tree }, unmount() {} })
  await import("@/main")
}, 15_000)

beforeEach(() => {
  session.authenticated = true
  history.replaceState(null, "", "#/settings?tab=account")
  vi.spyOn(sync, "startSyncLoop").mockReturnValue(() => {})
  vi.spyOn(boot, "prefetchPrimaryRoutes").mockReturnValue(() => {})
  vi.stubGlobal("fetch", async (url: string) => {
    const path = url.split("/api/v1/")[1]
    if (path === "auth/status") return Response.json({ initialized: true, authenticated: session.authenticated, user: session.authenticated ? user : null })
    if (path === "auth/logout") session.authenticated = false
    if (path === "auth/login") {
      session.authenticated = true
      return Response.json({ user, token: "test" })
    }
    if (path === "auth/preferences") return Response.json(defaults)
    if (path.startsWith("widgets/bundle")) return Response.json({ month: monthISO(), today_expense_cents: 1850 })
    return Response.json({ items: [] })
  })
  ios.getLaunchUrl.mockResolvedValue(undefined)
  ios.syncWidgetBundle.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  client.clear()
  clearAuthToken()
  localStorage.removeItem("bio")
  setActiveSyncUser(0)
  ios.getLaunchUrl.mockReset()
  ios.syncWidgetBundle.mockReset()
  vi.restoreAllMocks()
})

afterAll(() => vi.unstubAllGlobals())

export { app, ios, session, user }
