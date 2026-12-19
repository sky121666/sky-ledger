// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { TipProvider } from "./components/ui"
import { Identity } from "./features/identity"
import {
  clearBootSession,
  readBootPrefs,
  readLastUsername,
  writeBootAuth,
} from "./lib/bootCache"

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.dataset.theme = "stone"
  document.documentElement.dataset.accent = "emerald"
  document.documentElement.dataset.dark = "false"
  delete document.documentElement.dataset.switching
  document.documentElement.style.colorScheme = ""
})

it("记住上次用户名并在登录后自动聚焦密码输入框，支持一键清空", () => {
  const user = { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01T00:00:00Z" }
  writeBootAuth({ initialized: true, authenticated: true, user })
  clearBootSession()
  expect(readLastUsername()).toBe("sky")

  render(
    <TipProvider>
      <Identity initialized={true} />
    </TipProvider>,
  )

  const userInput = screen.getByLabelText("用户名") as HTMLInputElement
  const pwdInput = screen.getByLabelText("密码") as HTMLInputElement
  expect(userInput.value).toBe("sky")
  expect(document.activeElement).toBe(pwdInput)

  fireEvent.click(screen.getByRole("button", { name: "清空用户名" }))
  expect(userInput.value).toBe("")
  expect(readLastUsername()).toBe("")
  expect(document.activeElement).toBe(userInput)
})

it("密码框检测大写锁定状态并在失焦或关闭后隐藏", () => {
  render(
    <TipProvider>
      <Identity initialized={true} />
    </TipProvider>,
  )

  const pwdInput = screen.getByLabelText("密码")
  expect(screen.queryByText("大写锁定")).toBeNull()

  fireEvent.keyDown(pwdInput, { key: "A", modifierCapsLock: true })
  expect(screen.getByText("大写锁定")).not.toBeNull()

  fireEvent.keyUp(pwdInput, { key: "A", modifierCapsLock: false })
  expect(screen.queryByText("大写锁定")).toBeNull()

  fireEvent.keyDown(pwdInput, { key: "B", modifierCapsLock: true })
  expect(screen.getByText("大写锁定")).not.toBeNull()
  fireEvent.blur(pwdInput)
  expect(screen.queryByText("大写锁定")).toBeNull()
})

it("顶部外观胶囊可切换冷灰、靛蓝主色与深色并持久化", () => {
  render(
    <TipProvider>
      <Identity initialized={true} />
    </TipProvider>,
  )

  fireEvent.click(screen.getByRole("button", { name: "切换冷灰" }))
  fireEvent.click(screen.getByRole("button", { name: "主色：靛蓝" }))
  fireEvent.click(screen.getByRole("button", { name: "切换深色" }))

  expect(document.documentElement.dataset.theme).toBe("zinc")
  expect(document.documentElement.dataset.accent).toBe("indigo")
  expect(document.documentElement.dataset.dark).toBe("true")
  const prefs = readBootPrefs()
  expect(prefs?.theme).toBe("zinc")
  expect(prefs?.accent).toBe("indigo")
  expect(prefs?.color_mode).toBe("dark")
})

it("首次初始化显示强度胶囊与一致状态，不一致提交触发晃动与提示", () => {
  const { container } = render(
    <TipProvider>
      <Identity initialized={false} />
    </TipProvider>,
  )

  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "sky" } })
  const pwdInput = screen.getByLabelText("密码")
  const confirmInput = screen.getByLabelText("确认密码")

  fireEvent.change(pwdInput, { target: { value: "1234" } })
  expect(screen.getByText("偏短")).not.toBeNull()

  fireEvent.change(pwdInput, { target: { value: "abcdef" } })
  expect(screen.getByText("可用")).not.toBeNull()

  fireEvent.change(pwdInput, { target: { value: "Secret12345" } })
  expect(screen.getByText("高强度")).not.toBeNull()

  fireEvent.change(confirmInput, { target: { value: "Secret12345" } })
  expect(screen.getByText("密码一致")).not.toBeNull()

  fireEvent.change(confirmInput, { target: { value: "Mismatch123" } })
  expect(screen.getByText("尚未一致")).not.toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "创建账本" }))
  const form = container.querySelector("form")
  expect(form?.className).toContain("auth-shake")
  expect(screen.getByRole("alert").textContent).toContain("两次输入的密码不一致")
})
