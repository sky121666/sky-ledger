// @vitest-environment jsdom
import { app, ios, session, user } from "@/test/mobileSession"
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { useWidgetSession } from "@/useWidgetSync"
import { expect, it, vi } from "vitest"
import * as boot from "@/lib/bootCache"
import { clearAuthToken, getActiveSyncUser, getAuthToken, setActiveSyncUser, setAuthToken, syncWidgetBundle } from "@/platform/bridge"
import { principalId, verifyPrincipal } from "@/platform/bookSession"

it.each(["退出登录", "会话过期", "使用密码登录"])("%s时立即清除小组件，未完成的旧写入不能恢复金额", async reason => {
  let finish!: () => void
  let snapshot = "旧快照"
  ios.syncWidgetBundle.mockImplementation(async ({ json }: { json: string }) => {
    if (json) await new Promise<void>(resolve => { finish = resolve })
    snapshot = json
  })
  if (reason === "使用密码登录") {
    session.authenticated = false
    localStorage.bio = "on"
    verifyPrincipal(user.id)
    setActiveSyncUser(user.id)
    setAuthToken("test")
    boot.writeBootAuth({ initialized: true, authenticated: true, user })
    void syncWidgetBundle({ today_expense_cents: 1850 })
  }
  render(app)
  await waitFor(() => expect(finish).toBeTypeOf("function"))
  if (reason === "会话过期") act(() => { window.dispatchEvent(new Event("expired")) })
  else fireEvent.click(await screen.findByRole("button", { name: reason }))
  await screen.findByLabelText("密码")
  expect(principalId()).toBe(0)
  expect(getActiveSyncUser()).toBe(0)
  expect(getAuthToken()).toBeNull()
  expect(snapshot).toBe("")
  await act(async () => finish())
  expect(snapshot).toBe("")
  expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith({ json: "" })
})

it("切换用户时跳过尚未开始的旧快照，最后只展示新用户金额", async () => {
  let finish!: () => void
  const amounts: number[] = []
  ios.syncWidgetBundle.mockImplementation(async ({ json }: { json: string }) => {
    const cents = json ? JSON.parse(json).today_expense_cents : 0
    if (cents === 1850) await new Promise<void>(resolve => { finish = resolve })
    amounts.push(cents)
  })
  verifyPrincipal(1)
  setActiveSyncUser(1)
  const first = syncWidgetBundle({ today_expense_cents: 1850 })
  const queued = syncWidgetBundle({ today_expense_cents: 2000 })
  clearAuthToken()
  setActiveSyncUser(0)
  const cleared = syncWidgetBundle(null)
  verifyPrincipal(2)
  setActiveSyncUser(2)
  const next = syncWidgetBundle({ today_expense_cents: 300 })
  finish()
  await Promise.all([first, queued, cleared, next])
  expect(amounts).not.toContain(2000)
  expect(amounts.slice(-2)).toEqual([0, 300])
})

it("已解除身份但旧同步订阅尚未卸载时，不允许再次写入金额", async () => {
  verifyPrincipal(1)
  setActiveSyncUser(1)
  clearAuthToken()
  await syncWidgetBundle({ today_expense_cents: 1850 })
  expect(ios.syncWidgetBundle).not.toHaveBeenCalled()
})

function watchFailure() {
  renderHook(() => useWidgetSession(false, true))
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const warn = vi.spyOn(toast, "error").mockReturnValue(1)
  return { log, warn }
}

it("首次清除失败后重试成功，不报警", async () => {
  const { log, warn } = watchFailure()
  ios.syncWidgetBundle.mockRejectedValueOnce(Error("busy"))
  await syncWidgetBundle(null)
  expect(ios.syncWidgetBundle.mock.calls).toEqual([[{ json: "" }], [{ json: "" }]])
  expect(log).not.toHaveBeenCalled()
  expect(warn).not.toHaveBeenCalled()
})

it.each(["前台", "同步"])("两次清除失败后上报并提示，下一次%s时优先补清", async mode => {
  const { log, warn } = watchFailure()
  ios.syncWidgetBundle.mockRejectedValueOnce(Error("busy")).mockRejectedValueOnce(Error("busy"))
  await syncWidgetBundle(null)
  expect(ios.syncWidgetBundle).toHaveBeenCalledTimes(2)
  expect(log).toHaveBeenCalledOnce()
  expect(warn).toHaveBeenCalledWith("清除桌面小组件金额失败，请稍后重试或手动移除小组件")
  if (mode === "前台") {
    document.dispatchEvent(new Event("visibilitychange"))
    expect(ios.syncWidgetBundle).toHaveBeenCalledTimes(3)
  }
  verifyPrincipal(1)
  setActiveSyncUser(1)
  const data = { today_expense_cents: 500 }
  await syncWidgetBundle(data)
  expect(ios.syncWidgetBundle.mock.calls.slice(2)).toEqual([[{ json: "" }], [{ json: JSON.stringify(data) }]])
})

it("普通写入失败时不重试也不触发清除告警", async () => {
  const { log, warn } = watchFailure()
  verifyPrincipal(1)
  setActiveSyncUser(1)
  ios.syncWidgetBundle.mockRejectedValueOnce(Error("busy"))
  await syncWidgetBundle({ today_expense_cents: 500 })
  expect(ios.syncWidgetBundle).toHaveBeenCalledOnce()
  expect(log).not.toHaveBeenCalled()
  expect(warn).not.toHaveBeenCalled()
})

it.each([{ code: "UNIMPLEMENTED" }, Error("not implemented"), Error("缺少 json 或 App Group")])("插件不可用时不重试也不告警 %s", async error => {
  const { log, warn } = watchFailure()
  ios.syncWidgetBundle.mockRejectedValueOnce(error)
  await syncWidgetBundle(null)
  expect(ios.syncWidgetBundle).toHaveBeenCalledOnce()
  expect(log).not.toHaveBeenCalled()
  expect(warn).not.toHaveBeenCalled()
})
