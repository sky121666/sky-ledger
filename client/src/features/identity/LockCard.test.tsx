// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import * as dom from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { client } from "@/core"
import * as bridge from "@/platform/bridge"
import { LockCard } from "./LockCard"

vi.mock("react-dom/client", { spy: true })
vi.mock("@/platform/bridge", async (original) => ({ ...await original<typeof bridge>(), mobile: true }))

let root: dom.Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  cleanup()
  client.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function expectRetry() {
  expect(screen.queryByText("已解锁")).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "生物识别解锁" }).disabled).toBe(false)
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "使用密码登录" }).disabled).toBe(false)
}

it("启动进入生物识别锁屏，原生取消和重试报错经 run 处理后仍锁定，可切换密码登录", { timeout: 15_000 }, async () => {
  document.body.innerHTML = '<div id="root"></div>'
  localStorage.bio = "on"
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const unlock = vi.spyOn(bridge, "unlock").mockResolvedValueOnce(false).mockRejectedValueOnce(Error("验证失败"))
  let widget: unknown = { today_expense_cents: 1850 }
  const sync = vi.spyOn(bridge, "syncWidgetBundle").mockImplementation(async bundle => { widget = bundle })
  bridge.setActiveSyncUser(1)
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ initialized: true, authenticated: false, user: null })
  await act(async () => { await import("@/main") })
  root = vi.mocked(dom.createRoot).mock.results.at(-1)!.value
  for (const attempt of [1, 2]) {
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "生物识别解锁" })) })
    expect(unlock).toHaveBeenCalledTimes(attempt)
    expect(api).not.toHaveBeenCalled()
    expectRetry()
  }
  expect(sync).toHaveBeenCalled()
  for (const call of sync.mock.calls) expect(call).toEqual([null])
  fireEvent.click(screen.getByRole("button", { name: "使用密码登录" }))
  expect(await screen.findByLabelText("密码")).toBeTruthy()
  expect(bridge.getActiveSyncUser()).toBe(0)
  expect(widget).toBeNull()
})

it.each([false, undefined, "true"])("回调返回 %j 时可重试，仅布尔 true 显示已解锁", async (result) => {
  const onUnlock = vi.fn().mockResolvedValueOnce(result).mockResolvedValueOnce(true)
  render(<LockCard onUnlock={onUnlock} onFallback={vi.fn()} />)
  const retry = screen.getByRole("button", { name: "生物识别解锁" })
  await act(async () => { fireEvent.click(retry) })
  expectRetry()
  await act(async () => { fireEvent.click(retry) })
  expect(onUnlock).toHaveBeenCalledTimes(2)
  expect(screen.getByText("已解锁")).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "使用密码登录" }).disabled).toBe(true)
})

it("验证期间禁用两个按钮，回调直接抛错后恢复密码入口", async () => {
  let reject!: (error: Error) => void
  const onUnlock = () => new Promise<never>((_, fail) => { reject = fail })
  const onFallback = vi.fn()
  render(<LockCard onUnlock={onUnlock} onFallback={onFallback} />)
  const retry = screen.getByRole<HTMLButtonElement>("button", { name: "生物识别解锁" })
  const password = screen.getByRole<HTMLButtonElement>("button", { name: "使用密码登录" })
  fireEvent.click(retry)
  expect(retry.disabled).toBe(true)
  expect(password.disabled).toBe(true)
  await act(async () => { reject(Error("验证失败")) })
  expectRetry()
  fireEvent.click(password)
  expect(onFallback).toHaveBeenCalledOnce()
})
