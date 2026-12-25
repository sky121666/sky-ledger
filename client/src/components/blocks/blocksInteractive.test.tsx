// @vitest-environment jsdom
import { useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { CalendarHeatmap } from "./CalendarHeatmap"
import { InspectorDrawer } from "./InspectorDrawer"
import { LedgerItemRow } from "./LedgerItemRow"
import { QuickInputBar } from "./QuickInputBar"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("快记栏支持短语、模式、受控输入、预判和回车提交", () => {
  const submit = vi.fn()
  const phrase = vi.fn()
  const changeMode = vi.fn()
  function Entry() {
    const [value, setValue] = useState("")
    return (
      <QuickInputBar
        value={value}
        onChange={setValue}
        onSubmit={submit}
        modes={[{ id: "out", label: "支出" }, { id: "in", label: "收入" }]}
        mode="out"
        onModeChange={changeMode}
        phrases={["午餐"]}
        onSelectPhrase={phrase}
        predictions={value ? [{ label: "餐饮", tone: "accent" }] : []}
      />
    )
  }
  render(<Entry />)
  fireEvent.click(screen.getByText("午餐"))
  expect(phrase).toHaveBeenCalledWith("午餐")
  fireEvent.click(screen.getByRole("button", { name: "收入", pressed: false }))
  expect(changeMode).toHaveBeenCalledWith("in")
  const input = screen.getByRole<HTMLInputElement>("textbox")
  fireEvent.change(input, { target: { value: "  " } })
  fireEvent.submit(input.form!)
  expect(submit).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "午餐 28" } })
  expect(input.value).toBe("午餐 28")
  expect(screen.queryByText("午餐")).toBeNull()
  expect(screen.getByText("餐饮")).toBeTruthy()
  // jsdom 不执行 Enter 的隐式表单提交，按键未被拦截时模拟其默认动作。
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "记一笔" })
  expect(button.type).toBe("submit")
  if (fireEvent.keyDown(input, { key: "Enter" })) fireEvent.click(button)
  expect(submit).toHaveBeenCalledExactlyOnceWith("午餐 28")
})

it("核对、主内容和操作按钮独立响应", () => {
  const toggle = vi.fn()
  const open = vi.fn()
  const parent = vi.fn()
  render(
    <div onClick={parent}>
      <LedgerItemRow
        title="午餐" amountCents={2800} checkable onToggleCheck={toggle} onClick={open}
        actions={<button type="button">编辑</button>}
      />
    </div>,
  )
  fireEvent.click(screen.getByRole("checkbox", { name: "核对", checked: false }))
  expect(toggle).toHaveBeenCalledOnce()
  expect(parent).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("编辑"))
  expect(open).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: /午餐/ }))
  expect(open).toHaveBeenCalledOnce()
  expect(screen.getByText("−¥28.00")).toBeTruthy()
})

it.each(["income", "refund"] as const)("%s 显示正号且隐私模式遮蔽金额", (type) => {
  const props = { title: "入账", amountCents: -12345, type }
  const { rerender } = render(<LedgerItemRow {...props} />)
  expect(screen.getByText("+¥123.45")).toBeTruthy()
  rerender(<LedgerItemRow {...props} hidden />)
  expect(screen.queryByText(/123/)).toBeNull()
  expect(screen.getByText("••••")).toBeTruthy()
})

it.each([false, true])("检查器显示全部区域并可关闭，移动端 %s", (mobile) => {
  vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} }))
  const close = vi.fn()
  render(
    <InspectorDrawer open title="账单详情" subtitle="今天" footer="保存" onClose={close}>
      午餐记录
    </InspectorDrawer>,
  )
  const dialog = screen.getByRole("dialog", { name: "账单详情" })
  expect(dialog.classList.contains("z-50")).toBe(true)
  expect(dialog.classList.contains("z-[80]")).toBe(false)
  expect(dialog.hasAttribute("data-vaul-drawer")).toBe(mobile)
  for (const text of ["今天", "午餐记录", "保存"]) expect(screen.getByText(text)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  expect(close).toHaveBeenCalledOnce()
})

it("移动端检查器随可见视口调整底边距与高度避让键盘", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 })
  vi.stubGlobal("innerHeight", 844)
  vi.stubGlobal("visualViewport", viewport)
  render(
    <InspectorDrawer open title="品牌与图标" onClose={vi.fn()}>
      <input aria-label="品牌名称" />
    </InspectorDrawer>,
  )
  const dialog = screen.getByRole("dialog", { name: "品牌与图标" })
  act(() => {
    viewport.height = 480
    viewport.offsetTop = 0
    viewport.dispatchEvent(new Event("resize"))
  })
  await waitFor(() => expect(dialog.style.bottom).toBe("364px"))
  expect(dialog.style.maxHeight).toContain("480px")
  act(() => {
    viewport.height = 844
    viewport.dispatchEvent(new Event("resize"))
  })
  await waitFor(() => expect(dialog.style.bottom).toBe(""))
})

const days = { 23: { expenseCents: 28700, incomeCents: 95300 }, 24: { expenseCents: 100 } }

it("周一开列，闰年二月从周四开始，日期可选中和取消", () => {
  const select = vi.fn()
  const props = { year: 2024, month: 2, days, onSelectDate: select }
  const { container, rerender } = render(<CalendarHeatmap {...props} />)
  const buttons = screen.getAllByRole("button")
  expect(buttons).toHaveLength(29)
  const grid = buttons[0].parentElement!
  expect(Array.from(grid.children).slice(0, 7).map((el) => el.textContent).join("")).toBe("一二三四五六日")
  expect(grid.children[7 + 3]).toBe(buttons[0])
  const day = container.querySelector('[data-day="23"]')!
  expect(day.getAttribute("aria-pressed")).toBe("false")
  fireEvent.click(day)
  expect(select).toHaveBeenLastCalledWith("2024-02-23")
  rerender(<CalendarHeatmap {...props} selectedDate="2024-02-23" />)
  expect(day.getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(day)
  expect(select).toHaveBeenLastCalledWith("")
})

it("隐私模式清除日金额和热力差异，仅保留活动圆点", () => {
  const props = { year: 2024, month: 1, days }
  const { container, rerender } = render(<CalendarHeatmap {...props} />)
  expect(screen.getByText("−287")).toBeTruthy()
  expect(screen.getByText("+953")).toBeTruthy()
  const day = container.querySelector<HTMLElement>('[data-day="23"]')!
  expect(day.style.backgroundColor).toContain("color-mix")
  rerender(<CalendarHeatmap {...props} hidden />)
  expect(container.textContent).not.toMatch(/287|953/)
  expect(day.style.backgroundColor).toBe("")
  expect(day.textContent).toContain("•")
})
