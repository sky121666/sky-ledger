// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider } from "@/components/ui"
import { api, setOfflineState } from "@/platform/bridge"
import { Tool } from "."
import type { Device } from "./api"

const current: Device = {
  id: 21, device_name: "书房", platform: "Windows", is_current: true,
  created_at: "2026-03-01T10:00:00Z", last_active_at: "2026-03-07T10:04:30Z",
  last_sync_at: null, expires_at: "2026-03-31T10:00:00Z",
}
const phone = { ...current, id: 22, device_name: "随身手机", platform: "Android", is_current: false, last_sync_at: "2026-03-02T10:30:00Z" }
const tablet = { ...phone, id: 23, device_name: "随身平板", platform: "iPadOS" }
const list = (...items: Device[]) => Response.json({ items })

function mount(client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <ConfirmProvider><Tool /></ConfirmProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  setOfflineState(false)
  vi.unstubAllGlobals()
})

it("展示设备与真实同步记录，确认后仅撤销指定会话并重新读取列表", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(list(current, phone, tablet))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(list(current, tablet))
    .mockResolvedValueOnce(Response.json({ ok: true, revoked: 1 }))
    .mockResolvedValueOnce(list(current))
  vi.stubGlobal("fetch", fetch)
  mount()
  expect(await screen.findByText("当前设备")).toBeTruthy()
  expect(screen.getByText("尚未同步")).toBeTruthy()
  expect(screen.queryByRole("button", { name: /退出 书房/ })).toBeNull()
  const phones = screen.getByText("随身手机").closest("li")!
  expect(phones.querySelector('time[datetime="2026-03-02T10:30:00Z"]')).toBeTruthy()
  const exit = within(phones).getByRole("button", { name: "退出 随身手机 会话 #22" })
  fireEvent.click(exit)
  fireEvent.click(screen.getByRole("button", { name: "取消" }))
  expect(fetch).toHaveBeenCalledTimes(1)
  fireEvent.click(exit)
  fireEvent.click(screen.getByRole("button", { name: "确认退出" }))
  await waitFor(() => expect(screen.queryByText("随身手机")).toBeNull())
  expect(screen.getByText("随身平板")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "退出其他设备" }))
  expect(screen.getByRole("alertdialog", { name: "退出所有其他设备？" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "确认退出" }))
  expect(await screen.findByText("没有其他登录设备")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "退出其他设备" })).toBeNull()
  expect(fetch.mock.calls.map(([url, opts]) => [opts.method, url])).toEqual([
    ["GET", "/api/v1/auth/devices"],
    ["DELETE", "/api/v1/auth/devices/22"],
    ["GET", "/api/v1/auth/devices"],
    ["POST", "/api/v1/auth/devices/logout-others"],
    ["GET", "/api/v1/auth/devices"],
  ])
})

it("退出失败后以服务端结果为准，断网不显示过期设备，恢复后可刷新", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(list(current, phone))
    .mockResolvedValueOnce(Response.json({ error: { message: "撤销失败" } }, { status: 500 }))
    .mockResolvedValueOnce(list(current, phone))
    .mockRejectedValueOnce(new TypeError("network error"))
    .mockResolvedValueOnce(list(current))
  vi.stubGlobal("fetch", fetch)
  mount()
  fireEvent.click(await screen.findByRole("button", { name: "退出其他设备" }))
  fireEvent.click(screen.getByRole("button", { name: "确认退出" }))
  expect(await screen.findByText("撤销失败")).toBeTruthy()
  expect(screen.getByText("随身手机")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "刷新" }))
  expect(await screen.findByText("暂时无法连接服务器，请联网后刷新。")).toBeTruthy()
  expect(screen.queryByText("随身手机")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "刷新" }))
  expect(await screen.findByText("没有其他登录设备")).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(5)
})

it("刷新看到另一台设备刚同步，立即重读 30 秒内预取过的空明细并使相关账务失效", async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
  const path = "transactions?month=2026-03&page=1&page_size=30"
  const keys = [path, "accounts", "budgets?month=2026-03", "analytics/yearly?year=2026", "widgets/bundle?month=2026-03"]
  for (const key of [...keys, "preferences", "inventory"]) cache.setQueryData([key], { items: [] })
  const entry = { remark: "手机午餐", amount_cents: 1850 }
  const fetch = vi.fn()
    .mockResolvedValueOnce(list(current, { ...phone, last_sync_at: null }))
    .mockResolvedValueOnce(list(current, phone))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(list(current))
    .mockResolvedValueOnce(Response.json({ items: [entry] }))
  vi.stubGlobal("fetch", fetch)
  mount(cache)
  await screen.findByText("随身手机")
  expect(cache.getQueryState([path])?.isInvalidated).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "刷新" }))
  await waitFor(() => expect(document.querySelector('time[datetime="2026-03-02T10:30:00Z"]')).toBeTruthy())
  fireEvent.click(screen.getByRole("button", { name: "退出 随身手机 会话 #22" }))
  fireEvent.click(screen.getByRole("button", { name: "确认退出" }))
  await screen.findByText("没有其他登录设备")
  const data = await cache.fetchQuery({ queryKey: [path], queryFn: () => api(path) })
  expect(data.items).toEqual([entry])
  expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/v1/" + path)
  for (const key of keys.slice(1)) expect(cache.getQueryState([key])?.isInvalidated).toBe(true)
  for (const key of ["preferences", "inventory"]) expect(cache.getQueryState([key])?.isInvalidated).toBe(false)
})
