// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { save } from "@/core"
import { AiProviderModal } from "./AiProviderModal"
import { NotificationModal } from "./NotificationModal"

vi.mock("@/core", async (original) => ({ ...await original<typeof import("@/core")>(), save: vi.fn(async () => true) }))

const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

afterEach(() => {
  cleanup()
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll)
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it("新增本地服务商时可直接授权访问内网，预设本身不授予权限", async () => {
  render(<ConfirmProvider><AiProviderModal editor={{}} close={vi.fn()} /></ConfirmProvider>)
  fireEvent.click(screen.getByRole("button", { name: "Ollama" }))
  const toggle = screen.getByRole("switch", { name: "允许访问本机或内网地址", checked: false })
  expect(toggle.closest("details")).toBeNull()
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(save).toHaveBeenCalledWith("ai/providers",
    expect.objectContaining({ name: "Ollama", allow_private_ip: true, allow_data_upload: false }), "POST", expect.any(Function)))
})

it.each([8, -1])("切换自动推送时间后以数字 %i 提交", async (hour) => {
  render(<ConfirmProvider><NotificationModal initialType="webhook" close={vi.fn()} /></ConfirmProvider>)
  fireEvent.change(screen.getByLabelText("目标 Webhook URL"), { target: { value: "https://example.com/hook" } })
  fireEvent.click(screen.getByText("提醒规则"))
  const time = screen.getByRole("combobox", { name: "每日自动推送时间" })
  async function choose(name: string) {
    fireEvent.keyDown(time, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" })
  }
  await choose("每日 08:00")
  if (hour < 0) await choose("仅手动 / 关闭自动")
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(String),
    expect.objectContaining({ schedule_hour: hour }), "POST", expect.any(Function)))
})
