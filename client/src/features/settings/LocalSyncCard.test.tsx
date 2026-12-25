// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { toast } from "sonner"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import * as bridge from "@/platform/bridge"
import { LocalSyncCard } from "./LocalSyncCard"
import { LocalSyncPill } from "./LocalSyncPill"
import type { LocalSyncStatus } from "./localSyncApi"

const baseStatus: LocalSyncStatus = {
  enabled: true,
  configured: true,
  state: "synced",
  remote_url: "https://cloud.example.com",
  book_id: "main",
  book_epoch: "epoch-1",
  last_pulled_seq: 12,
  last_pushed_seq: 12,
  pending_count: 0,
  conflict_count: 0,
  last_synced_at: "2026-12-25T10:30:00Z",
  last_error: "",
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function stubDesktopLocal() {
  vi.stubGlobal("mygo", { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => {}) })
  vi.stubGlobal("__SKY_LOCAL_API__", "http://127.0.0.1:54123")
}

function LocationProbe() {
  const { pathname, search } = useLocation()
  return <div data-testid="loc">{pathname + search}</div>
}

function renderSync(ui: React.ReactNode, initialEntry = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <ConfirmProvider>
          <Routes>
            <Route path="*" element={<>{ui}<LocationProbe /></>} />
          </Routes>
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

it.each([
  [{ ...baseStatus, state: "synced" as const }, "已同步"],
  [{ ...baseStatus, state: "syncing" as const }, "同步中"],
  [{ ...baseStatus, state: "pending" as const, pending_count: 3 }, "离线待同步 3 条"],
  [{ ...baseStatus, state: "conflict" as const, conflict_count: 2 }, "冲突需查看 (2)"],
  [{ ...baseStatus, state: "error" as const, last_error: "网络超时" }, "同步异常"],
])("展示本地同步状态徽标 (%s -> %s)", async (status, expected) => {
  vi.spyOn(bridge, "api").mockResolvedValue(status)
  renderSync(<><LocalSyncPill /><LocalSyncCard /></>)
  expect((await screen.findAllByText(expected)).length).toBeGreaterThanOrEqual(2)
  if (status.last_error) {
    expect(screen.getByRole("alert").textContent).toContain("网络超时")
  }
})

it("支持未配置态通过配对链接一键绑定与手动填写绑定", async () => {
  stubDesktopLocal()
  vi.spyOn(toast, "success").mockReturnValue("ok")
  const unconfigured: LocalSyncStatus = { ...baseStatus, enabled: false, configured: false, state: "unconfigured", remote_url: "" }
  const apiSpy = vi.spyOn(bridge, "api").mockImplementation(async (path, method) => {
    if (path === "local-sync/status") return unconfigured
    if (path === "local-sync/config" && method === "PUT") return baseStatus
    return {}
  })
  renderSync(<LocalSyncCard />)
  const input = await screen.findByPlaceholderText("skyledger://pair?server=...&code=...")
  fireEvent.change(input, { target: { value: "skyledger://pair?server=https://cloud.example.com&code=xyz" } })
  fireEvent.click(screen.getByRole("button", { name: "一键绑定" }))
  await waitFor(() => {
    expect(apiSpy).toHaveBeenCalledWith("local-sync/config", "PUT", {
      pairing_link: "skyledger://pair?server=https://cloud.example.com&code=xyz",
      enabled: true,
    })
  })
  expect(await screen.findByText("https://cloud.example.com")).toBeTruthy()
})

it("点击立即同步调用 POST local-sync/run 并更新状态", async () => {
  vi.spyOn(toast, "success").mockReturnValue("ok")
  const pending: LocalSyncStatus = { ...baseStatus, state: "pending", pending_count: 2 }
  const apiSpy = vi.spyOn(bridge, "api").mockImplementation(async (path, method) => {
    if (path === "local-sync/status") return pending
    if (path === "local-sync/run" && method === "POST") {
      return { status: baseStatus, pushed: 2, pulled: 1 }
    }
    return {}
  })
  renderSync(<LocalSyncCard />)
  expect(await screen.findByText("离线待同步 2 条")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "立即同步" }))
  await waitFor(() => expect(apiSpy).toHaveBeenCalledWith("local-sync/run", "POST"))
  expect(await screen.findByText("已同步")).toBeTruthy()
  expect(toast.success).toHaveBeenCalledWith("同步完成（上传 2 条，拉取 1 条）")
})

it("断开同步经 AlertDialog 确认后提交禁用配置", async () => {
  vi.spyOn(toast, "success").mockReturnValue("ok")
  const disconnected: LocalSyncStatus = { ...baseStatus, enabled: false, configured: false, state: "unconfigured", remote_url: "" }
  const apiSpy = vi.spyOn(bridge, "api").mockImplementation(async (path, method) => {
    if (path === "local-sync/status") return baseStatus
    if (path === "local-sync/config" && method === "PUT") return disconnected
    return {}
  })
  renderSync(<LocalSyncCard />)
  fireEvent.click(await screen.findByRole("button", { name: "断开同步" }))
  expect(await screen.findByText("断开云端同步？")).toBeTruthy()
  expect(apiSpy).not.toHaveBeenCalledWith("local-sync/config", "PUT", expect.anything())
  fireEvent.click(screen.getByRole("button", { name: "确认断开" }))
  await waitFor(() => {
    expect(apiSpy).toHaveBeenCalledWith("local-sync/config", "PUT", {
      enabled: false,
      remote_url: "",
      token: "",
    })
  })
  expect(await screen.findByText("未绑定云端")).toBeTruthy()
})

it("云端模式返回 404 或未启用未配置时静默隐藏卡片与指示器", async () => {
  vi.spyOn(bridge, "api").mockRejectedValue(Object.assign(new Error("not found"), { httpStatus: 404 }))
  const { unmount } = renderSync(<><LocalSyncPill /><LocalSyncCard /></>)
  await waitFor(() => expect(bridge.api).toHaveBeenCalledWith("local-sync/status"))
  expect(screen.queryByText("本地与云端同步")).toBeNull()
  expect(screen.queryByRole("button", { name: /云端同步/ })).toBeNull()
  unmount()

  vi.spyOn(bridge, "api").mockResolvedValue({ ...baseStatus, enabled: false, configured: false, state: "unconfigured" })
  renderSync(<><LocalSyncPill /><LocalSyncCard /></>)
  await waitFor(() => expect(bridge.api).toHaveBeenCalled())
  expect(screen.queryByText("本地与云端同步")).toBeNull()
  expect(screen.queryByRole("button", { name: /云端同步/ })).toBeNull()
})

it("点击 LocalSyncPill 跳转至服务连接设置抽屉", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue(baseStatus)
  renderSync(<LocalSyncPill />)
  fireEvent.click(await screen.findByRole("button", { name: "云端同步：已同步" }))
  expect(screen.getByTestId("loc").textContent).toBe("/settings?section=server")
})
