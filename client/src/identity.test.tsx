// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ResponsiveModal, TipProvider, useDebouncedValue } from "./components/ui"
import { client, invalidateDomainQueries } from "./core"
import { Identity, SetupWizard } from "./features/identity"
import {
  clearBootSession,
  readBootPrefs,
  readLastUsername,
  writeBootAuth,
} from "./lib/bootCache"

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  vi.useRealTimers()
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

it("登录页保持克制：仅保留明暗切换，不含主题色板工作室", () => {
  render(
    <TipProvider>
      <Identity initialized={true} />
    </TipProvider>,
  )

  expect(screen.queryByRole("button", { name: "切换冷灰" })).toBeNull()
  expect(screen.queryByRole("button", { name: "主色：靛蓝" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "切换深色" }))
  expect(document.documentElement.dataset.dark).toBe("true")
  expect(readBootPrefs()?.color_mode).toBe("dark")
  expect(screen.getByRole("button", { name: "切换浅色" })).not.toBeNull()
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

function DebounceProbe({ value }: { value: string }) {
  return <div data-testid="debounced">{useDebouncedValue(value, 200)}</div>
}

it("useDebouncedValue 输入防抖 200ms，清空立即生效", () => {
  vi.useFakeTimers()
  const { rerender } = render(<DebounceProbe value="" />)
  expect(screen.getByTestId("debounced").textContent).toBe("")

  rerender(<DebounceProbe value="咖啡" />)
  expect(screen.getByTestId("debounced").textContent).toBe("")

  act(() => {
    vi.advanceTimersByTime(199)
  })
  expect(screen.getByTestId("debounced").textContent).toBe("")

  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(screen.getByTestId("debounced").textContent).toBe("咖啡")

  rerender(<DebounceProbe value="" />)
  expect(screen.getByTestId("debounced").textContent).toBe("")
})

it("invalidateDomainQueries 仅失效关联域，跳过 status、preferences 与无关缓存", async () => {
  const keys = [
    "status",
    "preferences",
    "categories?type=expense",
    "inventory?tab=all&q=",
    "widgets/bundle?month=2026-12",
  ]
  for (const key of keys) {
    client.setQueryData([key], { ok: true })
  }

  await invalidateDomainQueries("inventory/items")

  expect(client.getQueryState(["status"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["preferences"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["categories?type=expense"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["inventory?tab=all&q="])?.isInvalidated).toBe(true)
  expect(client.getQueryState(["widgets/bundle?month=2026-12"])?.isInvalidated).toBe(true)
})

it("初始化页根据后端数据库引擎显示准确文案并展示加密状态", () => {
  render(
    <TipProvider>
      <Identity initialized={false} dbDriver="postgres" encryptionEnabled={false} />
    </TipProvider>,
  )
  expect(screen.getByText("设置管理员账号，数据持久化保存在 PostgreSQL 服务")).not.toBeNull()
  expect(screen.getAllByText("PostgreSQL").length).toBeGreaterThan(0)
  expect(screen.getAllByText("未加密").length).toBeGreaterThan(0)
})

it("SetupWizard 支持跳过进入完成步骤并回调进入工作台", async () => {
  const onStepChange = vi.fn()
  const onFinish = vi.fn()
  const { rerender } = render(
    <TipProvider>
      <SetupWizard step="starter" dbDriver="postgres" encryptionEnabled={true} onStepChange={onStepChange} onFinish={onFinish} />
    </TipProvider>,
  )
  expect(screen.getByText("密钥已加密")).not.toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "先跳过" }))
  await vi.waitFor(() => expect(onStepChange).toHaveBeenCalledWith("done"))

  rerender(
    <TipProvider>
      <SetupWizard step="done" dbDriver="postgres" encryptionEnabled={true} onStepChange={onStepChange} onFinish={onFinish} />
    </TipProvider>,
  )
  fireEvent.click(screen.getByRole("button", { name: "进入工作台" }))
  expect(onFinish).toHaveBeenCalledWith("#/")
})

it("移动端视口登录页不自动聚焦输入框", () => {
  const original = window.matchMedia
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes("767px") || query.includes("coarse"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as typeof window.matchMedia
  try {
    render(
      <TipProvider>
        <Identity initialized={true} />
      </TipProvider>,
    )
    expect(document.activeElement).not.toBe(screen.getByLabelText("用户名"))
    expect(document.activeElement).not.toBe(screen.getByLabelText("密码"))
  } finally {
    window.matchMedia = original
  }
})

it("ResponsiveModal 打开时将焦点留在容器而非内部输入框", () => {
  render(
    <ResponsiveModal open title="新增测试" onClose={() => {}}>
      <input aria-label="测试输入" />
    </ResponsiveModal>,
  )
  const input = screen.getByLabelText("测试输入")
  expect(document.activeElement).not.toBe(input)
})
