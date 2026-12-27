// @vitest-environment jsdom
import { useState } from "react"
import { expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import * as haptics from "@/lib/haptics"
import { button, mount, writes } from "@/test/quickEntry"
import { AmountKeypad } from "./AmountKeypad"

function setViewport(mobile: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: mobile && query === "(max-width: 767px)",
    addEventListener() {},
    removeEventListener() {},
  }))
}

it("移动端默认激活自绘数字键盘，使用 inputMode=none，支持加减求值、保存与触觉反馈", async () => {
  setViewport(true)
  const tap = vi.spyOn(haptics, "hapticTap")
  const { close } = mount({})
  const amount = screen.getByLabelText<HTMLInputElement>("金额（元）")
  expect(amount.getAttribute("inputmode")).toBe("none")

  const keypad = screen.getByRole("group", { name: "数字键盘" })
  const key = (name: string) => within(keypad).getByRole("button", { name })

  fireEvent.click(key("1"))
  fireEvent.click(key("2"))
  fireEvent.click(key("."))
  fireEvent.click(key("5"))
  fireEvent.click(key("加"))
  expect(within(keypad).queryByRole("button", { name: "保存" })).toBeNull()
  expect(key("计算结果")).toBeTruthy()

  fireEvent.click(key("2"))
  fireEvent.click(key("8"))
  expect(amount.value).toBe("12.5+28")
  expect(screen.getByText("= ¥40.50")).toBeTruthy()

  fireEvent.click(key("计算结果"))
  expect(amount.value).toBe("40.5")
  expect(key("保存")).toBeTruthy()
  expect(tap).toHaveBeenCalledWith("light")
  expect(tap).toHaveBeenCalledWith("medium")

  fireEvent.click(key("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes()[0].body).toMatchObject({ amount_cents: 4050 })
})

it("移动端聚焦备注、标签或 AI 识票输入时自动收起自绘键盘，点击金额区重新呼出", () => {
  setViewport(true)
  mount({}, false, true)
  expect(screen.getByRole("group", { name: "数字键盘" })).toBeTruthy()

  fireEvent.focus(screen.getByPlaceholderText("例如：昨天午饭 28 元"))
  expect(screen.queryByRole("group", { name: "数字键盘" })).toBeNull()

  fireEvent.click(screen.getByLabelText("金额（元）"))
  expect(screen.getByRole("group", { name: "数字键盘" })).toBeTruthy()

  fireEvent.click(screen.getByText("更多设置"))
  fireEvent.focus(screen.getByLabelText("备注"))
  expect(screen.queryByRole("group", { name: "数字键盘" })).toBeNull()

  fireEvent.click(screen.getByLabelText("金额（元）"))
  expect(screen.getByRole("group", { name: "数字键盘" })).toBeTruthy()

  fireEvent.focus(screen.getByLabelText("标签"))
  expect(screen.queryByRole("group", { name: "数字键盘" })).toBeNull()
})

it("移动端自绘键盘支持「再记一笔」轻量入口并保留键盘激活", async () => {
  setViewport(true)
  const { close } = mount({})
  const keypad = screen.getByRole("group", { name: "数字键盘" })
  fireEvent.click(within(keypad).getByRole("button", { name: "9" }))
  fireEvent.click(within(keypad).getByRole("button", { name: "再记一笔" }))
  expect(await screen.findByText("已记录 ¥9.00")).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
  expect(screen.getByLabelText<HTMLInputElement>("金额（元）").value).toBe("")
  expect(screen.getByRole("group", { name: "数字键盘" })).toBeTruthy()
})

it("桌面端保持 inputMode=decimal 且不渲染底部自绘数字键盘", () => {
  setViewport(false)
  mount()
  expect(screen.getByLabelText("金额（元）").getAttribute("inputmode")).toBe("decimal")
  expect(screen.queryByRole("group", { name: "数字键盘" })).toBeNull()
  expect(button("保存")).toBeTruthy()
  expect(button("保存并继续")).toBeTruthy()
})

it("移动端数字键盘与账户横向滚动条均禁用 Vaul 拖拽，点击金额区外框可失焦备注并聚焦金额框", () => {
  setViewport(true)
  mount({})
  const keypad = screen.getByRole("group", { name: "数字键盘" })
  expect(keypad.hasAttribute("data-vaul-no-drag")).toBe(true)
  const accountGroup = screen.getByRole("group", { name: "付款账户" })
  expect(accountGroup.querySelector("[data-vaul-no-drag]")).not.toBeNull()

  fireEvent.click(screen.getByText("更多设置"))
  const remark = screen.getByLabelText<HTMLInputElement>("备注")
  remark.focus()
  fireEvent.focus(remark)
  expect(document.activeElement).toBe(remark)
  expect(screen.queryByRole("group", { name: "数字键盘" })).toBeNull()

  fireEvent.click(screen.getByText("¥"))
  expect(document.activeElement).toBe(screen.getByLabelText("金额（元）"))
  expect(screen.getByRole("group", { name: "数字键盘" })).toBeTruthy()
})

it("算式求值小于等于零时给出内联提示而非静默写入负数，且提交校验受 MAX_AMOUNT_CENTS 限制", async () => {
  setViewport(true)
  const { close } = mount({})
  const amount = screen.getByLabelText<HTMLInputElement>("金额（元）")
  const keypad = screen.getByRole("group", { name: "数字键盘" })
  const key = (name: string) => within(keypad).getByRole("button", { name })

  fireEvent.click(key("1"))
  fireEvent.click(key("0"))
  fireEvent.click(key("加"))
  fireEvent.click(key("减"))
  fireEvent.click(key("2"))
  fireEvent.click(key("0"))
  expect(amount.value).toBe("10-20")

  fireEvent.click(key("计算结果"))
  expect(within(keypad).getByRole("alert").textContent).toBe("金额必须大于零")
  expect(amount.value).toBe("10-20")

  fireEvent.change(amount, { target: { value: "999999999.99+0.01" } })
  fireEvent.click(key("再记一笔"))
  expect(await screen.findByText("金额超出上限")).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
})

it("点击计算结果求值 12+3 时替换按钮而非复用 DOM 节点，不触发外层表单提交", () => {
  const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
  function Harness() {
    const [value, setValue] = useState("12+3")
    return (
      <form id="calc-form" onSubmit={onSubmit}>
        <output aria-label="当前金额">{value}</output>
        <AmountKeypad value={value} onChange={setValue} busy={false} blocked={false} emptyNext={false} submitting={false} formId="calc-form" />
      </form>
    )
  }
  render(<Harness />)
  const evalBtn = screen.getByRole("button", { name: "计算结果" })
  fireEvent.click(evalBtn)
  expect(screen.getByLabelText("当前金额").textContent).toBe("15")
  const submitBtn = screen.getByRole("button", { name: "保存" })
  expect(submitBtn).not.toBe(evalBtn)
  expect(onSubmit).not.toHaveBeenCalled()
})
