// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const path = "accounts?include_archived=false"
const accounts = {
  items: [{ id: 1, name: "现金钱包", type: "cash", icon: "wallet", balance_cents: 500 }],
  net_worth: { total_assets_cents: 500, net_assets_cents: 500, total_liabilities_cents: 0 },
}

afterEach(async () => {
  cleanup()
  const { client } = await import("@/core")
  client.clear()
  client.unmount()
  const { onlineManager } = await import("@tanstack/react-query")
  onlineManager.setOnline(true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.doUnmock("@capacitor/core")
  localStorage.clear()
  sessionStorage.clear()
})

async function offlineDevice(platform: string, cached: boolean) {
  vi.resetModules()
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform },
    registerPlugin: () => ({ setPendingNotificationScope: async () => {} }),
  }))
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  stubOfflineDatabase()
  localStorage.setItem("server", "https://one.invalid")
  const { client } = await import("@/core")
  const { QueryClientProvider, onlineManager } = await import("@tanstack/react-query")
  const { verifyPrincipal } = await import("@/platform/bookSession")
  const { api, setActiveSyncUser } = await import("@/platform/bridge")
  const { ConfirmProvider } = await import("@/components/ui")
  const { Accounts } = await import("./Page")
  verifyPrincipal(1)
  setActiveSyncUser(1)
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(accounts))
  vi.stubGlobal("fetch", fetch)
  if (cached) await api(path)
  fetch.mockReset().mockRejectedValue(new TypeError("disconnected"))
  client.clear()
  client.mount()
  window.dispatchEvent(new Event("offline"))
  expect(onlineManager.isOnline()).toBe(false)
  render(<QueryClientProvider client={client}><MemoryRouter><ConfirmProvider><Accounts /></ConfirmProvider></MemoryRouter></QueryClientProvider>)
  return { client, fetch }
}

it.each(["android", "ios"])("%s 断网后账户内存查询为空，直接展示快照 500 分，重连立即刷新", async platform => {
  const { client, fetch } = await offlineDevice(platform, true)
  expect(client.getQueryState([path])?.fetchStatus).not.toBe("paused")
  await screen.findByRole("button", { name: /现金钱包/ })
  expect(screen.getAllByText("¥5.00").length).toBeGreaterThanOrEqual(2)
  expect(screen.queryByText("暂无账户")).toBeNull()
  expect(screen.queryByText("暂无余额流水")).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockImplementation(async (url: string) => Response.json(url.endsWith(path)
    ? { ...accounts, items: [{ ...accounts.items[0], name: "新钱包" }] } : { items: [] }))
  window.dispatchEvent(new Event("online"))
  await screen.findByRole("button", { name: /新钱包/ })
})

it("没有可用快照时明确提示，不将离线等同于空账本或零余额", async () => {
  const { client, fetch } = await offlineDevice("ios", false)
  await waitFor(() => expect(client.getQueryState([path])?.status).toBe("error"))
  await screen.findByText(/账户数据暂不可用/)
  expect(screen.queryByText("暂无账户")).toBeNull()
  expect(screen.queryByText("净资产")).toBeNull()
  expect(screen.queryAllByText("¥0.00")).toHaveLength(0)
  expect(fetch).not.toHaveBeenCalled()
})

it("主账本断网启动无首页快照时可重试，预取缺失项不重复弹窗", async () => {
  vi.resetModules()
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  stubOfflineDatabase()
  const { client } = await import("@/core")
  const { QueryClientProvider } = await import("@tanstack/react-query")
  const { verifyPrincipal } = await import("@/platform/bookSession")
  const { api, setActiveSyncUser } = await import("@/platform/bridge")
  const { ConfirmProvider, TipProvider } = await import("@/components/ui")
  const { Workspace } = await import("@/features/workspace")
  const { toast } = await import("sonner")
  const error = vi.spyOn(toast, "error")
  const success = vi.spyOn(toast, "success")
  verifyPrincipal(1)
  setActiveSyncUser(1)
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  client.mount()
  render(<QueryClientProvider client={client}><MemoryRouter><ConfirmProvider><TipProvider>
    <Workspace />
  </TipProvider></ConfirmProvider></MemoryRouter></QueryClientProvider>)
  await screen.findByRole("button", { name: "重试" })
  expect(screen.queryAllByText("¥0.00")).toHaveLength(0)
  await client.prefetchQuery({ queryKey: ["accounts"], queryFn: () => api("accounts") })
  expect(success).not.toHaveBeenCalled()
  expect(error).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})
