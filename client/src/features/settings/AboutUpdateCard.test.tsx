// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import { APP_VERSION, isVersionMismatch } from "@/platform/version"
import { AboutUpdateCard } from "./AboutUpdateCard"
import { Settings } from "./Page"

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
})

function renderCard(statusPayload: Record<string, unknown>, extraFetch?: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith("/auth/status")) return Response.json(statusPayload)
    if (extraFetch) return extraFetch(url)
    return Response.json({})
  })
  vi.stubGlobal("fetch", fetchMock)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AboutUpdateCard />
    </QueryClientProvider>,
  )
  return { fetchMock }
}

it("isVersionMismatch 仅在主次版本不一致时返回 true", () => {
  expect(isVersionMismatch("2.2.0", "2.2.3")).toBe(false)
  expect(isVersionMismatch("v2.2.0", "2.2.0-beta.1")).toBe(false)
  expect(isVersionMismatch("2.2.0", "2.1.9")).toBe(true)
  expect(isVersionMismatch("2.2.0", "3.0.0")).toBe(true)
  expect(isVersionMismatch("2.2.0", undefined)).toBe(false)
})

it("展示客户端/服务端版本、Schema、部署自检与版本不匹配警告", async () => {
  renderCard({
    initialized: true,
    authenticated: true,
    user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
    version: "2.1.0",
    schema_version: 11,
    encryption_enabled: false,
    jwt_secret_persistent: false,
    secure_transport: false,
  })
  expect(screen.getByText(`v${APP_VERSION}`)).toBeTruthy()
  expect(await screen.findByText("v2.1.0")).toBeTruthy()
  expect(screen.getByText("V11")).toBeTruthy()
  expect(screen.getByText("Web")).toBeTruthy()
  expect(screen.getByRole("alert").textContent).toContain("主次版本不一致")
  expect(screen.getByText("未持久化")).toBeTruthy()
  expect(screen.getByText("未加密")).toBeTruthy()
  expect(screen.getByText("非 HTTPS")).toBeTruthy()
})

it("Web 端点击检查更新请求 /api/v1/system/update?force=1 并显示升级指引", async () => {
  const { fetchMock } = renderCard(
    {
      initialized: true,
      authenticated: true,
      user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
      version: "2.2.0",
      schema_version: 11,
    },
    (url) => {
      if (url.includes("system/update?force=1")) {
        return Response.json({
          current_version: "2.2.0",
          latest_version: "2.3.0",
          has_update: true,
          release_url: "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
          release_notes: "新增预算分析与同步优化",
          checked_at: "2026-12-27T00:00:00Z",
          enabled: true,
        })
      }
      return Response.json({})
    },
  )
  await screen.findByText("V11")
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("发现新版本 v2.3.0")).toBeTruthy()
  expect(screen.getByRole("link", { name: "查看发布页" }).getAttribute("href")).toBe(
    "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
  )
  expect(screen.getByText(/新增预算分析/)).toBeTruthy()
  expect(screen.getByText(/docker compose pull/)).toBeTruthy()
  expect(fetchMock.mock.calls.some(([u]) => String(u).includes("system/update?force=1"))).toBe(true)
})

it("服务端关闭更新检查或返回降级 error 时正确提示而非显示已是最新版本", async () => {
  let payload: Record<string, unknown> = {
    current_version: "2.2.0",
    latest_version: "",
    has_update: false,
    release_url: "",
    release_notes: "",
    checked_at: "2026-12-27T00:00:00Z",
    enabled: false,
  }
  renderCard(
    {
      initialized: true,
      authenticated: true,
      user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
      version: "2.2.0",
      schema_version: 11,
    },
    (url) => (url.includes("system/update?force=1") ? Response.json(payload) : Response.json({})),
  )
  await screen.findByText("V11")
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("服务端已关闭自动更新检查")).toBeTruthy()
  expect(screen.queryByText("已是最新版本")).toBeNull()

  payload = {
    current_version: "2.2.0",
    latest_version: "",
    has_update: false,
    release_url: "",
    release_notes: "",
    checked_at: "2026-12-27T00:00:00Z",
    enabled: true,
    error: "无法连接到更新服务",
  }
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("无法连接到更新服务")).toBeTruthy()
  expect(screen.queryByText("已是最新版本")).toBeNull()
})

it("Desktop 端点击检查更新调用 window.mygo Desktop.CheckUpdate", async () => {
  const call = vi.fn(async (method: string) =>
    method === "Desktop.CheckUpdate"
      ? { current: "2.2.0", latest: "2.2.0", has_update: false, url: "", notes: "" }
      : undefined,
  )
  window.mygo = { platform: "darwin", call, on: vi.fn(() => () => undefined) }
  renderCard({ initialized: true, authenticated: true, user: null, version: "2.2.0", schema_version: 11 })
  expect(screen.getByText("macOS")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }))
  expect(await screen.findByText("已是最新版本")).toBeTruthy()
  expect(call).toHaveBeenCalledWith("Desktop.CheckUpdate")
})

it("设置页点击关于与更新可打开关于抽屉并显示当前版本徽章", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [], version: "2.2.0", schema_version: 11 })))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <QueryClientProvider client={qc}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
          <Routes>
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole("button", { name: /关于与更新/ }))
  expect(await screen.findByRole("dialog", { name: "关于与更新" })).toBeTruthy()
  await waitFor(() => expect(screen.getByText("版本与平台")).toBeTruthy())
})

it("本机零端口同源模式显示「本机同源」而非非 HTTPS 警告，远端 HTTP 部署保留警告", async () => {
  window.mygo = { platform: "android", call: vi.fn(), on: vi.fn(() => () => undefined) }
  window.__SKY_LOCAL_API__ = "http://127.0.0.1:0"
  renderCard({
    initialized: true,
    authenticated: true,
    user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
    version: "2.2.0",
    schema_version: 11,
    secure_transport: false,
  })
  expect(await screen.findByText("本机同源")).toBeTruthy()
  expect(screen.getByText("本机零端口同源运行，无需配置 HTTPS")).toBeTruthy()
  expect(screen.queryByText("非 HTTPS")).toBeNull()
  expect(screen.queryByText(/生产环境建议通过反向代理启用 HTTPS/)).toBeNull()

  cleanup()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
  renderCard({
    initialized: true,
    authenticated: true,
    user: { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01" },
    version: "2.2.0",
    schema_version: 11,
    secure_transport: false,
  })
  expect(await screen.findByText("非 HTTPS")).toBeTruthy()
  expect(screen.getByText("生产环境建议通过反向代理启用 HTTPS")).toBeTruthy()
  expect(screen.queryByText("本机同源")).toBeNull()
})
