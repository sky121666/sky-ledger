// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TipProvider } from "@/components/ui"
import { AppContext, defaults, monthISO } from "@/core"
import * as bridge from "@/platform/bridge"
import { NotificationCenterDrawer } from "@/NotificationCenterDrawer"
import {
  NotificationBellButton,
  closeNotificationCenter,
  dispatchHighPriorityNotifications,
  readDesktopNotifyEnabled,
  toggleDesktopNotify,
} from "./index"

const month = monthISO()
const cache = new QueryClient()

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  closeNotificationCenter()
  cleanup()
  cache.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockApi() {
  return vi.spyOn(bridge, "api").mockImplementation(async (path) => {
    if (path === `widgets/bundle?month=${month}`) {
      return { month, alerts: { expired_count: 1, expiring_soon_count: 0, upcoming_bills_count: 0 } }
    }
    if (path === `analytics/insights?month=${month}`) {
      return {
        alerts: [{ kind: "large", transaction: { id: 48, amount_cents: 8900, occurred_on: `${month}-02`, remark: "大额设备" } }],
        categories: [{ category_id: 4, name: "餐饮", limit_cents: 5000, expense_cents: 6200 }],
      }
    }
    if (path === "inventory?tab=expiring") {
      return { items: [{ id: 9, name: "布洛芬", is_medicine: true, urgency_status: "expired", earliest_expiry: `${month}-01` }] }
    }
    return { items: [] }
  })
}

function mountDrawer() {
  return render(
    <QueryClientProvider client={cache}>
      <AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
        <MemoryRouter>
          <TipProvider>
            <NotificationBellButton />
            <NotificationCenterDrawer />
          </TipProvider>
        </MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
  )
}

it("铃铛角标实时同步，抽屉支持原地已核对、全部已读与推送渠道直达", async () => {
  mockApi()
  mountDrawer()
  const bell = screen.getByRole("button", { name: "通知中心" })
  await waitFor(() => expect(bell.textContent).toBe("3"))
  fireEvent.click(bell)
  const drawer = await screen.findByRole("dialog", { name: "通知与提醒" })
  expect(within(drawer).getByRole("link", { name: "推送渠道" }).getAttribute("href")).toBe("/tools/notifications")
  const largeRow = within(drawer).getByText("大额支出").parentElement!.parentElement!
  fireEvent.click(within(largeRow).getByRole("button", { name: "已核对" }))
  await waitFor(() => expect(within(drawer).queryByText("大额支出")).toBeNull())
  expect(bell.textContent).toBe("2")
  fireEvent.click(within(drawer).getByRole("button", { name: "全部已读" }))
  await waitFor(() => expect(within(drawer).getByText("暂无待处理通知与提醒")).toBeTruthy())
  expect(bell.textContent).toBe("")
})

it("系统桌面提醒开关申请权限并持久化，高优提醒去重推送", async () => {
  const sent: Array<{ title: string; options?: NotificationOptions }> = []
  const requestPermission = vi.fn(async () => {
    MockNotification.permission = "granted"
    return "granted" as NotificationPermission
  })
  class MockNotification {
    static permission: NotificationPermission = "default"
    static requestPermission = requestPermission
    constructor(title: string, options?: NotificationOptions) {
      sent.push({ title, options })
    }
  }
  vi.stubGlobal("Notification", MockNotification)
  mockApi()
  mountDrawer()
  fireEvent.click(screen.getByRole("button", { name: "通知中心" }))
  const drawer = await screen.findByRole("dialog", { name: "通知与提醒" })
  const toggle = within(drawer).getByRole("switch", { name: "系统桌面提醒" })
  fireEvent.click(toggle)
  await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1))
  expect(readDesktopNotifyEnabled()).toBe(true)
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent.map((item) => item.title).sort()).toEqual(["分类预算超支", "药品已过期"])
  expect(dispatchHighPriorityNotifications(`sky_ai_digest_v1:7:main:${month}`, [
    { key: "over:4", kind: "over_budget", title: "分类预算超支", sub: "餐饮", href: "/budgets", actionLabel: "去处理" },
  ], false)).toBe(0)
  expect(await toggleDesktopNotify(false)).toBe(false)
  expect(readDesktopNotifyEnabled()).toBe(false)
})
