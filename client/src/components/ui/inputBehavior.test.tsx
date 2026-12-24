// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { IconPicker } from "@/components/bento/IconPicker"
import { BrandIconPicker } from "@/features/settings/BrandIconPicker"
import { ResponsiveModal, useDebouncedValue } from "./index"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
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

it("ResponsiveModal 打开时将焦点留在容器而非内部输入框", () => {
  render(
    <ResponsiveModal open title="新增测试" onClose={() => {}}>
      <input aria-label="测试输入" />
    </ResponsiveModal>,
  )
  const input = screen.getByLabelText("测试输入")
  expect(document.activeElement).not.toBe(input)
})

function mockMobile() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {},
  }))
}

function openPicker(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
  expect(screen.getByRole("heading", { name })).toBeTruthy()
  const search = screen.getByRole("textbox", { name: "搜索图标" })
  expect(document.activeElement).not.toBe(search)
}

it("移动端品牌图标抽屉打开时不聚焦搜索框，选择钱包后关闭", () => {
  mockMobile()
  const onChange = vi.fn()
  render(<BrandIconPicker value="bento" onChange={onChange} />)
  openPicker("选择品牌图标")
  fireEvent.click(screen.getByRole("button", { name: "钱包" }))
  expect(onChange).toHaveBeenCalledWith("wallet")
  // Vaul 退出动画期间仍保留已关闭的抽屉节点。
  expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull()
})

it("移动端紧凑图标选择器不聚焦搜索框，选中后只关闭内层弹窗", () => {
  mockMobile()
  const close = vi.fn()
  const onChange = vi.fn()
  render(
    <ResponsiveModal title="编辑账户" onClose={close}>
      <IconPicker compact ariaLabel="账户图标" value="bank" onChange={onChange} />
    </ResponsiveModal>,
  )
  openPicker("账户图标")
  fireEvent.click(screen.getByRole("button", { name: "钱包" }))
  expect(onChange).toHaveBeenCalledWith("wallet")
  expect(screen.queryByRole("dialog", { name: "账户图标" })).toBeNull()
  expect(screen.getByRole("dialog", { name: "编辑账户" })).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
})

it("移动端按 Escape 只关闭内层图标选择器", () => {
  mockMobile()
  const close = vi.fn()
  render(
    <ResponsiveModal title="编辑账户" onClose={close}>
      <IconPicker value="bank" onChange={vi.fn()} />
    </ResponsiveModal>,
  )
  openPicker("选择图标")
  fireEvent.keyDown(document, { key: "Escape" })
  expect(screen.queryByRole("dialog", { name: "选择图标" })).toBeNull()
  expect(close).not.toHaveBeenCalled()
})
