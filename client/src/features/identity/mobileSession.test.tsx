// @vitest-environment jsdom
import { app, ios, session, user } from "@/test/mobileSession"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { client } from "@/core"
import { verifyPrincipal } from "@/platform/bookSession"

const ai = "skyledger://ai-quick-entry"
const quick = "skyledger://quick-add"

function openUrl(url: string) {
  act(() => ios.listeners.forEach(fn => fn({ url })))
}

async function logout() {
  fireEvent.click(await screen.findByRole("button", { name: "退出登录" }))
  await screen.findByLabelText("密码")
  await screen.findByText("已退出登录")
}

async function login() {
  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "test" } })
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: "example" } })
  fireEvent.click(screen.getByRole("button", { name: "登录" }))
  await screen.findByRole("button", { name: "退出登录" })
}

it("iOS 记住最近一次打开的 AI 链接，退出再登录不能重复消费", async () => {
  render(app)
  await screen.findByRole("button", { name: "退出登录" })
  ios.getLaunchUrl.mockResolvedValue({ url: ai })
  openUrl(ai)
  fireEvent.click(await screen.findByText("关闭 AI 快记"))
  await logout()
  await login()
  expect(ios.getLaunchUrl).toHaveBeenCalledOnce()
  expect(screen.queryByText("关闭 AI 快记")).toBeNull()
})

it("同一快捷入口在未登录时再次主动打开，登录后仅响应本次事件", async () => {
  ios.getLaunchUrl.mockResolvedValueOnce({ url: quick })
  render(app)
  fireEvent.click(await screen.findByText("关闭普通快记"))
  await logout()
  openUrl(quick)
  openUrl(ai + "?amount_cents=1")
  expect(screen.queryByText("关闭普通快记")).toBeNull()
  await login()
  fireEvent.click(await screen.findByText("关闭普通快记"))
  await logout()
  await login()
  expect(screen.queryByText(/关闭.*快记/)).toBeNull()
})

it("实时入口已处理后，迟到的启动链接不再打开抽屉", async () => {
  let resolve!: (event: { url: string }) => void
  ios.getLaunchUrl.mockReturnValueOnce(new Promise(done => { resolve = done }))
  render(app)
  await screen.findByRole("button", { name: "退出登录" })
  openUrl(quick)
  fireEvent.click(await screen.findByText("关闭普通快记"))
  await act(async () => resolve({ url: ai }))
  expect(screen.queryByText(/关闭.*快记/)).toBeNull()
})

it("未登录时收到的快捷入口不进入家庭成员会话，也不带到后续管理员会话", async () => {
  session.authenticated = false
  render(app)
  await screen.findByLabelText("密码")
  openUrl(quick)
  const book = { id: "a".repeat(32), name: "共享账本", role: "viewer", kind: "family" } as const
  act(() => {
    verifyPrincipal(user.id, book, true)
    client.setQueryData(["status"], { initialized: true, authenticated: true, user, book })
  })
  await screen.findByText(/你有只读权限/)
  openUrl(ai)
  expect(screen.queryByText(/关闭.*快记/)).toBeNull()
  act(() => { window.dispatchEvent(new Event("expired")) })
  await screen.findByLabelText("密码")
  await login()
  expect(screen.queryByText(/关闭.*快记/)).toBeNull()
})
