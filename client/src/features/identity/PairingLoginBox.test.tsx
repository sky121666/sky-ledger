// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { client } from "@/core"
import { forgetPrincipal } from "@/platform/bookSession"
import { parsePairingLink } from "./pairing"
import { PairingLoginBox } from "./PairingLoginBox"

const validCode = "0123456789abcdef0123456789abcdef"

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  client.clear()
  forgetPrincipal(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector
})

it("严格校验 skyledger://pair 链接与 http/https origin", () => {
  expect(parsePairingLink(`  skyledger://pair?server=https%3A%2F%2Fledger.example.com%2F&code=${validCode}  `)).toEqual({
    server: "https://ledger.example.com",
    code: validCode,
  })
  expect(parsePairingLink(`skyledger://pair?server=http://192.168.1.10:8080&code=${validCode}`)).toEqual({
    server: "http://192.168.1.10:8080",
    code: validCode,
  })

  for (const bad of [
    "",
    "not-a-url",
    `https://ledger.example.com/pair?server=https://ledger.example.com&code=${validCode}`,
    `skyledger://other?server=https://ledger.example.com&code=${validCode}`,
    `skyledger://pair/extra?server=https://ledger.example.com&code=${validCode}`,
    `skyledger://pair?server=javascript:alert(1)&code=${validCode}`,
    `skyledger://pair?server=file:///etc/passwd&code=${validCode}`,
    `skyledger://pair?server=ledger.example.com&code=${validCode}`,
    `skyledger://pair?server=https://user:pass@ledger.example.com&code=${validCode}`,
    `skyledger://pair?server=https://ledger.example.com/api&code=${validCode}`,
    "skyledger://pair?server=https://ledger.example.com&code=short",
    "skyledger://pair?server=https://ledger.example.com&code=bad$code!value",
    `skyledger://pair?server=https://ledger.example.com:0&code=${validCode}`,
  ]) {
    expect(() => parsePairingLink(bad), `expected invalid: ${bad}`).toThrow()
  }
})

it("粘贴无效链接时不发送请求并提示错误", async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  render(<PairingLoginBox />)
  fireEvent.click(screen.getByRole("button", { name: "使用配对码登录" }))
  fireEvent.change(screen.getByLabelText("配对链接"), {
    target: { value: `skyledger://pair?server=javascript:alert(1)&code=${validCode}` },
  })
  fireEvent.click(screen.getByRole("button", { name: "配对登录" }))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(fetchMock).not.toHaveBeenCalled()
})

it("粘贴有效链接后预览服务器地址、保存 server URL 并完成配对登录", async () => {
  const origin = window.location.origin
  const user = { id: 1, username: "sky", display_name: "Sky", created_at: "2026-12-25T00:00:00Z" }
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ token: "tok-pair", user }))
    .mockResolvedValueOnce(Response.json({ initialized: true, authenticated: true, user }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ initialized: true, authenticated: true, user, db_driver: "sqlite" }))
  vi.stubGlobal("fetch", fetchMock)

  render(<PairingLoginBox />)
  fireEvent.click(screen.getByRole("button", { name: "使用配对码登录" }))
  fireEvent.change(screen.getByLabelText("配对链接"), {
    target: { value: `skyledger://pair?server=${encodeURIComponent(origin)}&code=${validCode}` },
  })
  expect(screen.getByText(origin)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "配对登录" }))

  await waitFor(() => {
    expect(client.getQueryData(["status"])).toMatchObject({
      initialized: true,
      authenticated: true,
      user,
      db_driver: "sqlite",
    })
  })
  expect(localStorage.getItem("server")).toBe(origin)
  expect(fetchMock.mock.calls[0]?.[0]).toBe(`${origin}/api/v1/auth/pair`)
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ code: validCode })
})

it("配对失败时展示服务端错误且不覆盖登录状态", async () => {
  const origin = "https://ledger.example.com"
  const fetchMock = vi.fn().mockResolvedValueOnce(
    Response.json({ error: { message: "配对码无效或已过期" } }, { status: 401 }),
  )
  vi.stubGlobal("fetch", fetchMock)

  render(<PairingLoginBox />)
  fireEvent.click(screen.getByRole("button", { name: "使用配对码登录" }))
  fireEvent.change(screen.getByLabelText("配对链接"), {
    target: { value: `skyledger://pair?server=${encodeURIComponent(origin)}&code=${validCode}` },
  })
  fireEvent.click(screen.getByRole("button", { name: "配对登录" }))

  expect(await screen.findByText("配对码无效或已过期")).toBeTruthy()
  expect(localStorage.getItem("server")).toBeNull()
})

it("无 BarcodeDetector 但支持摄像头时（如 iOS WKWebView）仍展示扫码按钮并打开实时取景弹窗", async () => {
  const stop = vi.fn()
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] })
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia },
    configurable: true,
  })
  const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
  const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined)
  try {
    render(<PairingLoginBox />)
    fireEvent.click(screen.getByRole("button", { name: "使用配对码登录" }))
    fireEvent.click(screen.getByRole("button", { name: "扫码登录" }))
    expect(await screen.findByText("扫描配对二维码")).toBeTruthy()
    expect(screen.getByLabelText("二维码扫描取景框").tagName.toLowerCase()).toBe("video")
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "取消" }))
    expect(stop).toHaveBeenCalled()
  } finally {
    playSpy.mockRestore()
    pauseSpy.mockRestore()
  }
})
