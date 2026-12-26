// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider } from "@/components/ui"
import { Tool } from "."
import type { Device } from "./api"

const current: Device = {
  id: 21,
  device_name: "书房",
  platform: "Windows",
  is_current: true,
  created_at: "2026-03-01T10:00:00Z",
  last_active_at: "2026-03-07T10:04:30Z",
  last_sync_at: null,
  expires_at: "2026-03-31T10:00:00Z",
}

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmProvider>
        <Tool />
      </ConfirmProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("点击配对新设备生成二维码 SVG、支持复制链接与刷新配对码", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })

  const exp1 = new Date(Date.now() + 180_000).toISOString()
  const exp2 = new Date(Date.now() + 180_000).toISOString()
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [current] }))
    .mockResolvedValueOnce(Response.json({ code: "0123456789abcdef0123456789abcdef", expires_at: exp1 }))
    .mockResolvedValueOnce(Response.json({ code: "fedcba9876543210fedcba9876543210", expires_at: exp2 }))
  vi.stubGlobal("fetch", fetchMock)

  mount()
  fireEvent.click(await screen.findByRole("button", { name: "配对新设备" }))

  const qr = await screen.findByRole("img", { name: "设备配对二维码" })
  expect(qr.tagName.toLowerCase()).toBe("svg")
  expect(qr.getAttribute("preserveAspectRatio")).toBeNull()
  expect(qr.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(20)
  expect(screen.getByText(/03:00|02:59/)).toBeTruthy()

  fireEvent.click(screen.getByRole("button", { name: "复制配对链接" }))
  await waitFor(() => {
    expect(writeText).toHaveBeenCalledWith(
      `skyledger://pair?server=${encodeURIComponent(window.location.origin)}&code=0123456789abcdef0123456789abcdef`,
    )
  })

  fireEvent.click(screen.getByRole("button", { name: "刷新配对码" }))
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
  expect(fetchMock.mock.calls.slice(1).map(([url, opts]) => [opts.method, url])).toEqual([
    ["POST", "/api/v1/auth/pairing-codes"],
    ["POST", "/api/v1/auth/pairing-codes"],
  ])
})

it("倒计时归零后展示过期提示并禁用复制按钮", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-25T12:00:00.000Z"))
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [current] }))
    .mockResolvedValueOnce(Response.json({
      code: "0123456789abcdef0123456789abcdef",
      expires_at: "2026-12-25T12:00:02.000Z",
    }))
  vi.stubGlobal("fetch", fetchMock)

  mount()
  await act(async () => { await Promise.resolve() })
  const openBtn = screen.getByRole("button", { name: "配对新设备" })
  fireEvent.click(openBtn)
  await act(async () => { await Promise.resolve() })

  expect(screen.getByText("00:02")).toBeTruthy()
  act(() => { vi.advanceTimersByTime(2500) })
  expect(screen.getByText("已过期")).toBeTruthy()
  expect(screen.getByText("配对码已过期，请点击刷新生成新的二维码")).toBeTruthy()
  expect((screen.getByRole("button", { name: "复制配对链接" }) as HTMLButtonElement).disabled).toBe(true)
})

it("支持自定义手机访问地址并实时更新配对链接", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  const exp = new Date(Date.now() + 180_000).toISOString()
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [current] }))
    .mockResolvedValueOnce(Response.json({ code: "0123456789abcdef0123456789abcdef", expires_at: exp }))
  vi.stubGlobal("fetch", fetchMock)

  mount()
  fireEvent.click(await screen.findByRole("button", { name: "配对新设备" }))
  await screen.findByRole("img", { name: "设备配对二维码" })

  const input = screen.queryByLabelText("供手机访问的服务器地址") ?? (() => {
    fireEvent.click(screen.getByRole("button", { name: "修改地址" }))
    return screen.getByLabelText("供手机访问的服务器地址")
  })()
  fireEvent.change(input, { target: { value: "http://192.168.1.10:8088/" } })
  fireEvent.click(screen.getByRole("button", { name: "复制配对链接" }))

  await waitFor(() => {
    expect(writeText).toHaveBeenCalledWith(
      `skyledger://pair?server=${encodeURIComponent("http://192.168.1.10:8088")}&code=0123456789abcdef0123456789abcdef`,
    )
  })
})

it("生成配对码失败时展示错误信息", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [current] }))
    .mockResolvedValueOnce(Response.json({ error: { message: "会话已过期" } }, { status: 401 }))
  vi.stubGlobal("fetch", fetchMock)

  mount()
  fireEvent.click(await screen.findByRole("button", { name: "配对新设备" }))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(screen.getByText("会话已过期")).toBeTruthy()
})
