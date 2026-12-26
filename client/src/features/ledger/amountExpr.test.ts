import { describe, expect, it } from "vitest"
import {
  applyAmountKey,
  evalAmountExpression,
  hasAmountOperator,
  MAX_AMOUNT_INT_DIGITS,
  type AmountKey,
} from "./amountExpr"

function run(initial: string, keys: AmountKey[]) {
  return keys.reduce((acc, key) => applyAmountKey(acc, key), initial)
}

describe("amountExpr 状态机", () => {
  it("支持数字、小数点与严格两位小数限制", () => {
    expect(run("", ["1", "2", ".", "3", "4", "5", "6"])).toBe("12.34")
    expect(run("", [".", ".", "5", ".", "2", "9"])).toBe("0.52")
    expect(run("", ["0", "0", "7"])).toBe("7")
    expect(run("", ["0", ".", "0", "5", "9"])).toBe("0.05")
    expect(run("12+", ["0", "0", "3", ".", "1", "2", "8"])).toBe("12+3.12")
  })

  it("支持加减运算符号规范与末尾运算符替换", () => {
    expect(run("", ["+", "-", "＋", "−"])).toBe("")
    expect(run("10+", ["−"])).toBe("10-")
    expect(run("10-", ["＋"])).toBe("10+")
    expect(run("10+", ["＋"])).toBe("10+")
    expect(run("12", ["＋", "−", "3", "−", "＋"])).toBe("12-3+")
    expect(run("-", ["＋"])).toBe("-")
    expect(run("12.", ["＋", "5"])).toBe("12+5")
    expect(run("12+", [".", "5"])).toBe("12+0.5")
  })

  it("支持退格与清空", () => {
    expect(run("12.3+4", ["⌫", "⌫", "⌫"])).toBe("12.")
    expect(run("12.3+4", ["C"])).toBe("")
    expect(run("", ["⌫"])).toBe("")
  })

  it("限制单段整数位数与求值上限", () => {
    const nine = "9".repeat(MAX_AMOUNT_INT_DIGITS)
    expect(applyAmountKey(nine, "8")).toBe(nine)
    expect(run(nine, [".", "9", "9", "9"])).toBe(`${nine}.99`)
    expect(() => applyAmountKey(`${nine}.99+0.01`, "=")).toThrow("金额超出上限")
  })

  it.each([
    ["0.1+0.2", "0.3", 30],
    ["19.99+0.01", "20", 2000],
    ["12.5+28", "40.5", 4050],
    ["100-36.8", "63.2", 6320],
    ["1-1.05", "-0.05", -5],
    ["10-10", "0", 0],
    ["2-7", "-5", -500],
  ])("基于整数分精确求值 %s -> %s (%d 分)", (raw, formatted, cents) => {
    expect(evalAmountExpression(raw)).toEqual({ cents, formatted })
    expect(applyAmountKey(raw, "=")).toBe(formatted)
  })

  it("对无效或不完整算式抛错", () => {
    expect(() => applyAmountKey("", "=")).toThrow("请输入金额")
    expect(() => applyAmountKey("12+", "=")).toThrow("请补充加减号后的金额")
    expect(() => applyAmountKey("12-", "=")).toThrow("请补充加减号后的金额")
  })

  it("正确识别表达式是否含二元运算符", () => {
    expect(hasAmountOperator("")).toBe(false)
    expect(hasAmountOperator("18.50")).toBe(false)
    expect(hasAmountOperator("-5")).toBe(false)
    expect(hasAmountOperator("12+")).toBe(true)
    expect(hasAmountOperator("12+3.5")).toBe(true)
    expect(hasAmountOperator("-5+10")).toBe(true)
    expect(hasAmountOperator("12−4")).toBe(true)
  })
})
