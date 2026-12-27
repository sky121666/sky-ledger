// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import { markSilentCheckDone } from "@/platform/updateChecker"
import { APP_VERSION, isVersionMismatch } from "@/platform/version"
import { AboutUpdateCard } from "./AboutUpdateCard"
import { Settings } from "./Page"

const BASE_STATUS = {
  initialized: true,
  authenticated: true,
  user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
  version: "2.2.0",
  schema_version: 11,
}

beforeEach(() => {
  localStorage.removeItem("sky_update_channel")
  localStorage.removeItem("sky_update_skipped_version")
  markSilentCheckDone()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  localStorage.removeItem("sky_update_channel")
  localStorage.removeItem("sky_update_skipped_version")
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
})

function renderCard(statusPayload: Record<string, unknown>, extraFetch?: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith("/auth/status")) return Response.json(statusPayload)
    return extraFetch ? extraFetch(url) : Response.json({})
  })
  vi.stubGlobal("fetch", fetchMock)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><AboutUpdateCard /></QueryClientProvider>)
  return { fetchMock }
}

it("isVersionMismatch 仅在主次版本不一致时返回 true", () => {
  expect(isVersionMismatch("2.2.0", "2.2.3")).toBe(false)
  expect(isVersionMismatch("v2.2.0", "2.2.0-beta.1")).toBe(false)
  expect(isVersionMismatch("2.2.0", "2.1.9")).toBe(true)
  expect(isVersionMismatch("2.2.0", "3.0.0")).toBe(true)
  expect(isVersionMismatch("2.2.0", undefined)).toBe(false)
})

it("展示版本、Schema、部署自检与版本不匹配警告", async () => {
  renderCard({ ...BASE_STATUS, version: "2.1.0", encryption_enabled: false, jwt_secret_persistent: false, secure_transport: false })
  expect(screen.getByText(`v${APP_VERSION}`)).toBeTruthy()
  expect(await screen.findByText("v2.1.0")).toBeTruthy()
  expect(screen.getByText("V11")).toBeTruthy()
  expect(screen.getByRole("alert").textContent).toContain("主次版本不一致")
  expect(screen.getByText("未持久化")).toBeTruthy()
  expect(screen.getByText("非 HTTPS")).toBeTruthy()
})

it("Web 端支持渠道切换、检查更新、弹窗跳过版本与清除跳过记录", async () => {
  const { fetchMock } = renderCard(BASE_STATUS, (url) => {
    if (url.includes("system/update")) {
      const beta = url.includes("channel=beta")
      return Response.json({
        current_version: "2.2.0",
        latest_version: beta ? "2.4.0-beta.1" : "2.3.0",
        has_update: true,
        release_url: "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
        release_notes: "新增预算分析与同步优化",
        checked_at: "2026-12-27T00:00:00Z",
        enabled: true,
        channel: beta ? "beta" : "stable",
      })
    }
    return Response.json({})
  })
  await screen.findByText("V11")
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("发现新版本 v2.3.0")).toBeTruthy()
  expect(fetchMock.mock.calls.some(([u]) => String(u).includes("channel=stable&force=1"))).toBe(true)

  fireEvent.click(screen.getByRole("button", { name: "查看更新详情" }))
  expect(await screen.findByRole("dialog", { name: "发现新版本" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "跳过此版本" }))
  expect(await screen.findByText("已跳过版本 v2.3.0")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "清除跳过记录" }))
  expect(screen.queryByText("已跳过版本 v2.3.0")).toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "测试版" }))
  expect(await screen.findByText("发现新版本 v2.4.0-beta.1")).toBeTruthy()
  expect(fetchMock.mock.calls.some(([u]) => String(u).includes("channel=beta&force=1"))).toBe(true)
})

it("服务端关闭更新检查或返回降级 error 时正确提示", async () => {
  let payload: Record<string, unknown> = {
    current_version: "2.2.0", latest_version: "", has_update: false, release_url: "", release_notes: "",
    checked_at: "2026-12-27T00:00:00Z", enabled: false,
  }
  renderCard(BASE_STATUS, (url) => (url.includes("system/update") ? Response.json(payload) : Response.json({})))
  await screen.findByText("V11")
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("服务端已关闭自动更新检查")).toBeTruthy()
  expect(screen.queryByText("已是最新版本")).toBeNull()

  payload = { ...payload, enabled: true, error: "无法连接到更新服务" }
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("无法连接到更新服务")).toBeTruthy()
})

it("PC 端支持自动更新 CTA 与回滚提示", async () => {
  const call = vi.fn(async (method: string) => {
    if (method === "Desktop.CheckUpdate") {
      return {
        current: "2.2.0", latest: "2.3.0", has_update: true,
        url: "https://example.com/rel", notes: "PC 优化", can_auto_update: true, rolled_back: true,
      }
    }
    if (method === "Desktop.InstallUpdate") return { status: "relaunching" }
    return undefined
  })
  window.mygo = { platform: "darwin", call, on: vi.fn(() => () => undefined) }
  renderCard(BASE_STATUS)
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText(/已自动回滚/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "查看更新详情" }))
  fireEvent.click(await screen.findByRole("button", { name: "立即下载并重启更新" }))
  await waitFor(() => expect(call).toHaveBeenCalledWith("Desktop.InstallUpdate"))
})

it("Android APK 安装 CTA 与 iOS 外部更新链接正常调用 MyGo 桥接", async () => {
  const call = vi.fn(async (method: string) =>
    method === "Mobile.InstallApk" ? { status: "permission_required" } : undefined,
  )
  window.mygo = { platform: "android", call, on: vi.fn(() => () => undefined) }
  const updatePayload = {
    current_version: "2.2.0", latest_version: "2.3.0", has_update: true,
    release_url: "https://example.com/rel", release_notes: "Mobile", checked_at: "2026-12-27T00:00:00Z", enabled: true,
    assets: {
      android_apk: { name: "sky.apk", url: "https://example.com/sky.apk", sha256: "deadbeef" },
      ios_ipa: { name: "sky.ipa", url: "https://example.com/sky-ios" },
    },
  }
  renderCard(BASE_STATUS, (url) => (url.includes("system/update") ? Response.json(updatePayload) : Response.json({})))
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  fireEvent.click(await screen.findByRole("button", { name: "查看更新详情" }))
  fireEvent.click(await screen.findByRole("button", { name: "下载并安装 APK" }))
  await waitFor(() => expect(call).toHaveBeenCalledWith("Mobile.InstallApk", "https://example.com/sky.apk", "deadbeef"))

  cleanup()
  const iosCall = vi.fn(async () => undefined)
  window.mygo = { platform: "ios", call: iosCall, on: vi.fn(() => () => undefined) }
  renderCard(BASE_STATUS, (url) => (url.includes("system/update") ? Response.json(updatePayload) : Response.json({})))
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  fireEvent.click(await screen.findByRole("button", { name: "查看更新详情" }))
  fireEvent.click(await screen.findByRole("button", { name: "前往更新" }))
  await waitFor(() => expect(iosCall).toHaveBeenCalledWith("Mobile.OpenExternalUrl", "https://example.com/sky-ios"))
})

it("设置页点击关于与更新可打开关于抽屉", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [], version: "2.2.0", schema_version: 11 })))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <QueryClientProvider client={qc}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
          <Routes><Route path="/settings" element={<Settings />} /></Routes>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole("button", { name: /关于与更新/ }))
  expect(await screen.findByRole("dialog", { name: "关于与更新" })).toBeTruthy()
  await waitFor(() => expect(screen.getByText("版本与平台")).toBeTruthy())
})

it("本机零端口同源模式显示「本机同源」而非非 HTTPS 警告", async () => {
  window.mygo = { platform: "android", call: vi.fn(), on: vi.fn(() => () => undefined) }
  window.__SKY_LOCAL_API__ = "http://127.0.0.1:0"
  renderCard({ ...BASE_STATUS, secure_transport: false })
  expect(await screen.findByText("本机同源")).toBeTruthy()
  expect(screen.queryByText("非 HTTPS")).toBeNull()
})
