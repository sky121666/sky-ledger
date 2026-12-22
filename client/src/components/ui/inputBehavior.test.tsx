// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import { ResponsiveModal, useDebouncedValue } from "./index"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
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
