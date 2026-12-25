import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import type { Preferences } from "@/types/api"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const defaultPreferences: Preferences = {
  theme: "stone",
  accent: "emerald",
  color_mode: "system",
  brand_title: "sky账本",
  brand_icon: "bento",
  brand_mode: "both",
  nav_mode: "top",
  rail_collapsed: false,
  hide_amounts: false,
  bento_widgets: ["budget", "recent", "spending", "monthly_flow", "net_worth", "accounts"],
  inventory_card_style: "ambient",
  inventory_bg_opacity: 20,
  pinned_tools: ["ask", "cards", "bank", "report"],
  ai_enabled: true,
  ai_auto_classify: false,
  ai_auto_create_category: false,
  ai_auto_create_rules: false,
}

export const txTypeLabels = {
  expense: "支出",
  income: "收入",
  transfer: "转账",
} as const

export const accountKindLabels = {
  cash: "现金",
  bank: "银行",
  wallet: "钱包",
  credit: "信用",
  loan: "贷款",
  investment: "投资",
  other: "其他",
} as const

export function todayISO() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function monthISO() {
  return todayISO().slice(0, 7)
}

export function formatMonthHeading(ym: string) {
  const [y, m] = ym.split("-")
  if (!y || !m) return ym
  return `${y} 年 ${Number(m)} 月`
}

export function cents(input: string): number {
  const trimmed = input.trim()
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) throw Error("金额最多保留两位小数")
  const [a, b = ""] = trimmed.replace("-", "").split(".")
  const n = Number(a + b.padEnd(2, "0")) * (trimmed.startsWith("-") ? -1 : 1)
  if (!Number.isSafeInteger(n)) throw Error("金额超出安全范围")
  return n
}

export function decimal(n: number): string {
  if (!Number.isSafeInteger(n)) throw Error("无效金额")
  const digits = String(Math.abs(n)).padStart(3, "0")
  return (n < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2)
}

export function formatMoney(value: number | undefined | null, withSymbol = true): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return "—"
  const neg = value < 0 ? "−" : ""
  const body = decimal(Math.abs(value)).replace(/\B(?=(\d{3})+\.)/g, ",")
  return `${neg}${withSymbol ? "¥" : ""}${body}`
}

function normalizeExpression(raw: string) {
  const expression = raw.trim().replace(/^[¥￥]/, "").replace(/＋/g, "+").replace(/[－−]/g, "-")
  return expression.split(/([+-])/).map((part) => {
    const value = part.trim()
    if (/\s/.test(value)) throw Error("金额格式无效")
    if (!value.includes(",")) return value
    if (!/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) throw Error("金额格式无效")
    return value.replace(/,/g, "")
  }).join("")
}

/**
 * Evaluates simple +/- arithmetic expressions like "12.5+28" or "100-36.8"
 * in exact integer cents without using eval().
 */
export function evalMoneyCents(raw: string): number {
  const cleaned = normalizeExpression(raw)
  if (/[+-]$/.test(cleaned)) throw Error("请补充加减号后的金额")
  if (!cleaned) throw Error("请输入金额")
  if (/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return cents(cleaned)
  if (!/^[+-]?\d+(\.\d{1,2})?([+-]\d+(\.\d{1,2})?)*$/.test(cleaned)) {
    throw Error("金额最多保留两位小数")
  }
  const tokens = cleaned.match(/[+-]?\d+(\.\d{1,2})?/g) || []
  let total = 0
  for (const token of tokens) {
    total += cents(token.startsWith("+") ? token.slice(1) : token)
    if (!Number.isSafeInteger(total)) throw Error("金额超出安全范围")
  }
  return total
}

export function hasArithmeticOp(raw: string): boolean {
  try {
    return /^[+-]?\d+(\.\d{1,2})?([+-]\d+(\.\d{1,2})?)+$/.test(normalizeExpression(raw))
  } catch {
    return false
  }
}

export function formatDeltaPercent(current: number, previous: number): string | null {
  if (!previous || previous <= 0) return null
  const pct = ((current - previous) / previous) * 100
  const sign = pct > 0 ? "+" : ""
  return `${sign}${pct.toFixed(1)}%`
}

export function makeIdempotencyKey(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")
}

export function optionsFrom<T extends { id: number | string; name: string }>(rows: T[]): Record<string, string> {
  return Object.fromEntries(rows.map((r) => [String(r.id), r.name]))
}
