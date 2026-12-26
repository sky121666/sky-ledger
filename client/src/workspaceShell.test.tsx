// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import * as dom from "react-dom/client"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { client, defaults, monthISO, todayISO } from "./core"
import { closeNotificationCenter } from "./features/aiInbox"
import * as bridge from "./platform/bridge"
import * as payments from "./platform/nativePayments"
import * as sync from "./platform/syncQueue"
import * as boot from "./lib/bootCache"

vi.mock("react-dom/client", { spy: true })

let root: dom.Root | undefined
afterEach(() => {
  closeNotificationCenter()
  act(() => root?.unmount())
  client.clear()
  bridge.setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("首页从摘要进入真实编辑器并带版本更新原记录，支付通知只显示一次且只在保存成功后清除", { timeout: 15_000 }, async () => {
  document.body.innerHTML = '<div id="root"></div>'
  history.replaceState(null, "", "#/?category_id=9")
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const createRoot = vi.mocked(dom.createRoot)
  vi.spyOn(sync, "startSyncLoop").mockReturnValue(() => {})
  vi.spyOn(boot, "prefetchPrimaryRoutes").mockReturnValue(() => {})
  vi.spyOn(payments, "listenPendingPayments").mockImplementation((_user, receive) => {
    receive([{ hash: "test-payment", merchant: "茶馆", amount_cents: 680, created_at: todayISO(), source: "wechat" }])
    return () => {}
  })
  const remove = vi.spyOn(payments, "removePendingPayment").mockReturnValue([])
  const row = { id: 42, type: "expense", occurred_on: todayISO(), amount_cents: 1850, remark: "咖啡", account_name: "工行" }
  const full = {
    ...row, account_id: 3, category_id: 9, category_name: "餐饮", to_account_id: null, tags: ["出差"],
    updated_at: "2025-03-20T01:00:00Z", exclude_from_stats: true,
  }
  const api = vi.spyOn(bridge, "api").mockImplementation(async (path, method, data) => {
    if (path === "auth/status") return { authenticated: true, initialized: true, user: { id: 7 } }
    if (path === "auth/preferences") return { ...defaults, bento_widgets: ["recent"] }
    if (path === "accounts") return { items: [{ id: 3, name: "工行", icon: "bank" }] }
    if (path === "categories?type=expense") return { items: [{ id: 9, name: "餐饮", icon: "tag" }] }
    if (path.startsWith("widgets/bundle")) return { month: monthISO(), recent_transactions: [row] }
    if (path.startsWith("transactions?")) return { items: [full] }
    if (method === "PUT" || method === "POST") return { ...full, ...(data as object) }
    return { items: [] }
  })
  vi.spyOn(bridge, "request").mockResolvedValue(Response.json({
    transaction: full, items: [], used_bytes: 0, used_count: 0,
    max_total_bytes: 48 << 20, max_total_count: 1000, max_file_bytes: 8 << 20, max_per_transaction: 8,
  }))
  await act(async () => { await import("./main") })
  root = createRoot.mock.results[0].value
  fireEvent.click(await screen.findByText("咖啡"))
  expect(await screen.findByRole("dialog", { name: "交易详情" })).toBeTruthy()
  fireEvent.keyDown(window, { key: "n" })
  expect(screen.queryByRole("dialog", { name: "记一笔" })).toBeNull()
  fireEvent.click(await screen.findByRole("button", { name: "编辑这笔" }))
  expect(await screen.findByRole("dialog", { name: "编辑交易" })).toBeTruthy()
  expect(screen.getByDisplayValue("18.50")).toBeTruthy()
  fireEvent.change(screen.getByLabelText("备注"), { target: { value: "出差咖啡" } })
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(api).toHaveBeenCalledWith(
    "transactions/42", "PUT",
    expect.objectContaining({ remark: "出差咖啡", amount_cents: 1850, occurred_on: todayISO(), account_id: 3, category_id: 9, tags: ["出差"], exclude_from_stats: true }),
    undefined, { "If-Unmodified-Since": full.updated_at },
  ))
  expect(location.hash).toBe("#/?category_id=9")
  expect(remove).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: "确认记账" })).toBeNull()
  fireEvent.click(await screen.findByRole("button", { name: /通知中心/ }))
  fireEvent.click(await screen.findByRole("button", { name: "确认记账" }))
  expect(screen.getByDisplayValue("6.80")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "确认记账" }))
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith(7, "test-payment"))
  expect(remove).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("region", { name: "待处理" })).toBeNull()
})
