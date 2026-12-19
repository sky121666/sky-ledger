// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import { Button, EmptyState, useDelayedFlag } from "./components/ui"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("Button loading 状态禁用并保留原文字宽度", () => {
  render(<Button loading>保存</Button>)
  const btn = screen.getByRole("button", { name: "保存" })
  expect(btn.hasAttribute("disabled")).toBe(true)
  expect(btn.getAttribute("aria-busy")).toBe("true")
  const ghostLabel = btn.querySelector(".invisible")
  expect(ghostLabel?.textContent).toBe("保存")
  expect(btn.querySelector("svg.animate-spin")).not.toBeNull()
})

it("EmptyState no-results 播报 status，all-done 不渲染多余交互", () => {
  const { rerender } = render(
    <EmptyState kind="no-results" title="没有匹配的交易" description="可调整筛选条件" />,
  )
  const status = screen.getByRole("status")
  expect(status.getAttribute("aria-live")).toBe("polite")
  expect(status.textContent).toContain("没有匹配的交易")

  rerender(<EmptyState kind="all-done" title="待买清单已买齐" />)
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.queryByRole("button")).toBeNull()
  expect(screen.getByText("待买清单已买齐")).not.toBeNull()
})

function DelayProbe({ active }: { active: boolean }) {
  const visible = useDelayedFlag(active, 260, 420)
  return <div data-testid="probe">{visible ? "shown" : "hidden"}</div>
}

it("useDelayedFlag 短延迟不闪烁，出现后至少维持最小显示时长", () => {
  vi.useFakeTimers()
  const { rerender } = render(<DelayProbe active={true} />)
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  act(() => {
    vi.advanceTimersByTime(150)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  rerender(<DelayProbe active={false} />)
  act(() => {
    vi.advanceTimersByTime(300)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  rerender(<DelayProbe active={true} />)
  act(() => {
    vi.advanceTimersByTime(260)
  })
  expect(screen.getByTestId("probe").textContent).toBe("shown")

  rerender(<DelayProbe active={false} />)
  act(() => {
    vi.advanceTimersByTime(200)
  })
  expect(screen.getByTestId("probe").textContent).toBe("shown")

  act(() => {
    vi.advanceTimersByTime(250)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")
})
