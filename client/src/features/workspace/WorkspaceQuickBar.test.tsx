// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import { WorkspaceQuickBar } from "./WorkspaceQuickBar"

afterEach(cleanup)

it("本地预览支出，提交去空白的快记文本并清空，忽略空输入", () => {
  const quick = vi.fn()
  render(
    <AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick }}>
      <WorkspaceQuickBar />
    </AppContext.Provider>,
  )
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "快速记账" })
  fireEvent.change(input, { target: { value: "  午餐 38  " } })
  expect(screen.getByText("支出")).toBeTruthy()
  expect(screen.getByText("¥38.00")).toBeTruthy()
  expect(quick).not.toHaveBeenCalled()
  fireEvent.submit(input.form!)
  expect(quick).toHaveBeenCalledWith("午餐 38")
  expect(input.value).toBe("")
  expect(screen.queryByText("¥38.00")).toBeNull()
  expect(submit.disabled).toBe(true)
  fireEvent.submit(input.form!)
  expect(quick).toHaveBeenCalledTimes(1)
})
