// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ColorPicker } from "./ColorPicker"
import { IconPicker } from "./IconPicker"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("ColorPicker 支持直接粘贴十六进制色值并阻止回车误提交父表单", () => {
  const onChange = vi.fn()
  const onSubmit = vi.fn((e: Event) => e.preventDefault())
  render(
    <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
      <ColorPicker value="blue" onChange={onChange} />
    </form>,
  )
  fireEvent.click(screen.getByRole("button", { name: "选择颜色" }))
  const hexInput = screen.getByRole("textbox", { name: "十六进制色值" })
  fireEvent.change(hexInput, { target: { value: "#E11D48" } })
  expect(onChange).toHaveBeenCalledWith("#e11d48")
  fireEvent.keyDown(hexInput, { key: "Enter" })
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.queryByRole("textbox", { name: "十六进制色值" })).toBeNull()
})

it("ColorPicker 失焦时恢复有效色值并支持省略井号", () => {
  const onChange = vi.fn()
  render(<ColorPicker value="#2563eb" onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: "选择颜色" }))
  const hexInput = screen.getByRole("textbox", { name: "十六进制色值" }) as HTMLInputElement
  fireEvent.change(hexInput, { target: { value: "invalid" } })
  fireEvent.blur(hexInput)
  expect(hexInput.value).toBe("#2563eb")
  fireEvent.change(hexInput, { target: { value: "0ea5e9" } })
  expect(onChange).toHaveBeenLastCalledWith("#0ea5e9")
})

it("IconPicker 桌面端弹出层限制最大高度并独立滚动图标网格", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  }))
  render(<IconPicker value="bank" onChange={vi.fn()} />)
  fireEvent.click(screen.getByRole("button", { name: "选择图标" }))
  const popover = document.querySelector('[data-slot="popover-content"]') as HTMLElement
  expect(popover.className).toContain("max-h-[min(360px,var(--radix-popover-content-available-height))]")
  expect(popover.className).toContain("overflow-hidden")
  expect(popover.className).toContain("flex-col")
})
