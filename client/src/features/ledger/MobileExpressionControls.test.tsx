// @vitest-environment jsdom
import { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { AmountFocalInput } from "./AmountFocalInput"

afterEach(cleanup)

function Amount({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  return <AmountFocalInput value={value} onChange={setValue} />
}

const button = (name: string) => screen.getByRole("button", { name })
function press(...names: string[]) {
  for (const name of names) fireEvent.click(button(name))
}

function open(initial = "") {
  render(<Amount initial={initial} />)
  press("输入算式")
  return screen.getByRole<HTMLInputElement>("textbox", { name: "金额（元）" })
}

it("默认仅显示输入算式按钮，展开后按行显示 4×4 键盘，可再次收起", () => {
  render(<Amount initial="" />)
  expect(screen.getAllByRole("button")).toEqual([button("输入算式")])
  expect(button("输入算式").getAttribute("aria-expanded")).toBe("false")
  press("输入算式")
  const keys = screen.getAllByRole("button").slice(1)
  expect(keys).toHaveLength(16)
  expect(keys.map((key) => key.textContent).join("")).toBe("789⌫456＋123−.0C=")
  expect(keys[0].parentElement?.classList.contains("grid-cols-4")).toBe(true)
  press("收起键盘")
  expect(screen.getAllByRole("button")).toEqual([button("输入算式")])
})

it("各操作数只能输入一个小数点，空段自动补零", () => {
  const input = open()
  press(".", ".", "5", ".", "插入加号", ".", "2", ".", "5")
  expect(input.value).toBe("0.5+0.25")
})

it("加减号不能起始，末尾连续点击可切换运算符", () => {
  const input = open()
  press("插入减号", "插入加号", "2", "插入加号", "插入减号", "1", "插入减号", "插入加号")
  expect(input.value).toBe("2-1+")
})

it.each([
  ["12+3.5", "15.5"], ["10+2", "12"], ["12+0.34", "12.34"],
  ["2-7", "-5"], ["0.1+0.2", "0.3"], ["10-10", "0"], ["1-1.05", "-0.05"],
])("按整数分计算 %s 得到 %s", (raw, expected) => {
  const input = open(raw)
  press("计算结果")
  expect(input.value).toBe(expected)
})

it("无效算式保留原值和提示，可退格修正或清空", () => {
  const input = open("12+")
  press("计算结果")
  expect(input.value).toBe("12+")
  expect(screen.getByText("算式无效")).toBeTruthy()
  press("退格")
  expect(input.value).toBe("12")
  expect(screen.queryByText("算式无效")).toBeNull()
  press("清空")
  expect(input.value).toBe("")
})

it("按键阻止指针和鼠标默认行为，金额框不获得焦点", () => {
  const input = open()
  let focused = false
  input.addEventListener("focus", () => { focused = true })
  for (const key of screen.getAllByRole("button").slice(1)) {
    expect(fireEvent.pointerDown(key)).toBe(false)
    expect(fireEvent.mouseDown(key)).toBe(false)
    fireEvent.click(key)
  }
  expect(focused).toBe(false)
})
