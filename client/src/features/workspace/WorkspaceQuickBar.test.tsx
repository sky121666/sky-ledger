// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { MemoryRouter, useLocation } from "react-router-dom"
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

function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}

it("路由内创建借条、分期和入库，AA 保留快记入口", () => {
  const quick = vi.fn()
  render(
    <AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick }}>
      <MemoryRouter><WorkspaceQuickBar /><Location /></MemoryRouter>
    </AppContext.Provider>,
  )
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
  for (const [value, name, prefix] of [
    ["借给小明 500", "建借条", "/liabilities?intent=lending"],
    ["手机 3600 分12期", "建分期", "/liabilities?intent=plan"],
    ["入库 牛奶 3瓶", "去入库", "/inventory?intent=create"],
  ]) {
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByRole("button", { name }))
    expect(input.value).toBe("")
    expect(screen.getByTestId("location").textContent).toContain(prefix)
  }
  expect(quick).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "  聚餐 AA 50  " } })
  fireEvent.click(screen.getByRole("button", { name: "快速记账" }))
  expect(quick).toHaveBeenCalledWith("聚餐 AA 50")
})

it("路由外降级到 hash 并保留编码后的借入信息", () => {
  const previous = window.location.hash
  try {
    render(<WorkspaceQuickBar />)
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
    fireEvent.change(input, { target: { value: "小王借我 12.34" } })
    fireEvent.submit(input.form!)
    expect(window.location.hash).toContain("#/liabilities?intent=lending&direction=borrowed")
    expect(new URLSearchParams(window.location.hash.split("?")[1]).get("counterparty")).toBe("小王")
    expect(input.value).toBe("")
  } finally { window.location.hash = previous }
})
