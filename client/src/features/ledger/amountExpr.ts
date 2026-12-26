import { decimal, evalMoneyCents } from "@/lib/utils"

export type AmountKey =
  | "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
  | "." | "+" | "-" | "＋" | "−" | "⌫" | "C" | "="

export const MAX_AMOUNT_INT_DIGITS = 9
export const MAX_AMOUNT_CENTS = 99_999_999_999

const OP_PATTERN = /[+＋−－-]/

export function hasAmountOperator(value: string): boolean {
  return OP_PATTERN.test(value.trimStart().slice(1))
}

function trailingOperand(value: string): string {
  return value.split(OP_PATTERN).at(-1)?.trim() ?? ""
}

export function evalAmountExpression(value: string): { cents: number; formatted: string } {
  const total = evalMoneyCents(value)
  if (Math.abs(total) > MAX_AMOUNT_CENTS) throw Error("金额超出上限")
  return { cents: total, formatted: decimal(total).replace(/\.?0+$/, "") }
}

export function applyAmountKey(value: string, key: AmountKey): string {
  if (key === "C") return ""
  if (key === "⌫") return value.slice(0, -1)
  if (key === "=") return evalAmountExpression(value).formatted

  const operand = trailingOperand(value)
  if (key === "+" || key === "＋" || key === "-" || key === "−") {
    const op = key === "+" || key === "＋" ? "+" : "-"
    if (!operand) {
      const trimmed = value.trimEnd()
      if (trimmed.length > 1 && OP_PATTERN.test(trimmed.slice(-1))) {
        return trimmed.slice(0, -1) + op
      }
      return value
    }
    const base = value.endsWith(".") ? value.slice(0, -1) : value
    return base + op
  }

  if (key === ".") {
    if (operand.includes(".")) return value
    return value + (operand ? "." : "0.")
  }

  if (!/^\d$/.test(key)) return value
  const dotIndex = operand.indexOf(".")
  if (dotIndex >= 0) {
    if (operand.length - dotIndex - 1 >= 2) return value
    return value + key
  }
  if (operand === "0") {
    return key === "0" ? value : value.slice(0, -1) + key
  }
  if (operand.length >= MAX_AMOUNT_INT_DIGITS) return value
  return value + key
}
