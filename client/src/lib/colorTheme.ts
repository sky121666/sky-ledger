import type { ColorTheme } from "@/types/core"
import { applyAccentVars, pickOnColor } from "./accentTheme"

export interface ThemePreset extends ColorTheme {
  subtitle: string
}

export const DEFAULT_THEME_PREVIEW: ColorTheme = {
  id: "default",
  name: "默认翡翠",
  surface_tint: "#94a3b8",
  accent: "#0f766e",
  income: "#12855f",
  expense: "#cf465c",
  warn: "#d97706",
  chart: "#334155",
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "oat-editorial",
    name: "燕麦纸感",
    subtitle: "温润暖米手账风",
    surface_tint: "#d6c7b2",
    accent: "#9a5b32",
    income: "#2e7d5b",
    expense: "#c2413b",
    warn: "#c9821f",
    chart: "#574c44",
  },
  {
    id: "nordic-cobalt",
    name: "北境钴蓝",
    subtitle: "冷静金融专业感",
    surface_tint: "#94a9c4",
    accent: "#2563eb",
    income: "#0f8a6c",
    expense: "#d9465f",
    warn: "#d97706",
    chart: "#3b5998",
  },
  {
    id: "matcha-zen",
    name: "抹茶竹韵",
    subtitle: "青竹宣纸护眼调",
    surface_tint: "#a3b899",
    accent: "#3f6a4e",
    income: "#1b8759",
    expense: "#c8523b",
    warn: "#c68b23",
    chart: "#405c4d",
  },
  {
    id: "private-gold",
    name: "私行黑金",
    subtitle: "暖曜石配香槟金",
    surface_tint: "#b8a68e",
    accent: "#b08238",
    income: "#228b68",
    expense: "#b84056",
    warn: "#d4922a",
    chart: "#6d5c46",
  },
  {
    id: "sakura-velvet",
    name: "暮樱丝绒",
    subtitle: "柔雾玫瑰低饱和",
    surface_tint: "#cbb3be",
    accent: "#b83b6f",
    income: "#1f8a70",
    expense: "#d43f5e",
    warn: "#d47a2a",
    chart: "#6f4e7c",
  },
  {
    id: "ink-mono",
    name: "极简水墨",
    subtitle: "宣纸墨黑点朱砂",
    surface_tint: "#a1a1aa",
    accent: "#27272a",
    income: "#3f6258",
    expense: "#b91c1c",
    warn: "#a16207",
    chart: "#52525b",
  },
]

const HEX6_RE = /^#[0-9a-f]{6}$/
const ID_RE = /^[a-z0-9-]{1,32}$/

const THEME_VAR_KEYS = [
  "--bg", "--card", "--slot", "--slot-hover", "--glass", "--liquid-glass-bg", "--key-top", "--key-bot",
  "--ink", "--ink-secondary", "--muted", "--edge", "--edge-strong",
  "--accent", "--accent-soft", "--accent-ink", "--on",
  "--income", "--income-soft", "--danger", "--danger-soft",
  "--warn", "--warn-soft", "--chart-expense",
] as const

export function isValidHex6(value: unknown): value is string {
  return typeof value === "string" && HEX6_RE.test(value)
}

export function isValidColorTheme(value: unknown): value is ColorTheme {
  if (!value || typeof value !== "object") return false
  const ct = value as Record<string, unknown>
  return (
    typeof ct.id === "string" && ID_RE.test(ct.id) &&
    typeof ct.name === "string" && ct.name.trim().length > 0 && ct.name.trim().length <= 24 &&
    isValidHex6(ct.surface_tint) &&
    isValidHex6(ct.accent) &&
    isValidHex6(ct.income) &&
    isValidHex6(ct.expense) &&
    isValidHex6(ct.warn) &&
    isValidHex6(ct.chart)
  )
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")
}

function mix(hexA: string, hexB: string, ratio: number): string {
  const a = hexToRgb(hexA)
  const b = hexToRgb(hexB)
  return rgbToHex([
    a[0] * (1 - ratio) + b[0] * ratio,
    a[1] * (1 - ratio) + b[1] * ratio,
    a[2] * (1 - ratio) + b[2] * ratio,
  ])
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function adaptSemantic(hex: string, dark: boolean, minDarkLum = 0.22): string {
  const lum = luminance(hex)
  if (dark) {
    if (lum < 0.08) return mix(hex, "#ffffff", 0.56)
    if (lum < minDarkLum) return mix(hex, "#ffffff", 0.34)
    return hex
  }
  if (lum > 0.58) return mix(hex, "#0f172a", 0.32)
  return hex
}

export function clearColorThemeVars(root: HTMLElement): void {
  for (const key of THEME_VAR_KEYS) root.style.removeProperty(key)
}

export function applyColorThemeVars(
  root: HTMLElement,
  colorTheme: ColorTheme | null | undefined,
  accent: string,
  dark: boolean,
): void {
  if (!colorTheme || !isValidColorTheme(colorTheme)) {
    clearColorThemeVars(root)
    applyAccentVars(root, accent, dark)
    return
  }

  const tint = colorTheme.surface_tint
  const bg = dark ? mix("#0b0e13", tint, 0.09) : mix("#f7f8fa", tint, 0.05)
  const card = dark ? mix("#141821", tint, 0.10) : "#ffffff"
  const slot = dark ? mix("#1c222e", tint, 0.12) : mix("#f4f5f7", tint, 0.05)
  const slotHover = dark ? mix("#252d3c", tint, 0.14) : mix("#ebedf1", tint, 0.08)
  const glass = rgba(dark ? bg : card, 0.86)
  const liquidGlassBg = rgba(card, 0.72)
  const keyTop = dark ? mix("#1b212e", tint, 0.10) : card
  const keyBot = dark ? mix("#131822", tint, 0.10) : mix("#f4f5f7", tint, 0.04)
  const ink = dark ? mix("#f3f4f6", tint, 0.08) : mix("#0f172a", tint, 0.06)
  const inkSecondary = dark ? mix("#cbd5e1", tint, 0.10) : mix("#334155", tint, 0.08)
  const muted = dark ? mix("#8b95a7", tint, 0.12) : mix("#64748b", tint, 0.08)
  const edge = dark ? rgba("#ffffff", 0.08) : rgba(ink, 0.065)
  const edgeStrong = dark ? rgba("#ffffff", 0.15) : rgba(ink, 0.12)

  const resolvedAccent = adaptSemantic(colorTheme.accent, dark, 0.16)
  const on = pickOnColor(resolvedAccent)
  const accentInk = dark
    ? (luminance(resolvedAccent) < 0.30 ? mix(resolvedAccent, "#ffffff", 0.36) : resolvedAccent)
    : (luminance(colorTheme.accent) > 0.36 ? mix(colorTheme.accent, "#0f172a", 0.32) : colorTheme.accent)

  const income = adaptSemantic(colorTheme.income, dark, 0.24)
  const expense = adaptSemantic(colorTheme.expense, dark, 0.24)
  const warn = adaptSemantic(colorTheme.warn, dark, 0.28)
  const chart = adaptSemantic(colorTheme.chart, dark, 0.28)

  const vars: Record<(typeof THEME_VAR_KEYS)[number], string> = {
    "--bg": bg,
    "--card": card,
    "--slot": slot,
    "--slot-hover": slotHover,
    "--glass": glass,
    "--liquid-glass-bg": liquidGlassBg,
    "--key-top": keyTop,
    "--key-bot": keyBot,
    "--ink": ink,
    "--ink-secondary": inkSecondary,
    "--muted": muted,
    "--edge": edge,
    "--edge-strong": edgeStrong,
    "--accent": resolvedAccent,
    "--accent-soft": rgba(resolvedAccent, dark ? 0.17 : 0.11),
    "--accent-ink": accentInk,
    "--on": on,
    "--income": income,
    "--income-soft": rgba(income, dark ? 0.15 : 0.10),
    "--danger": expense,
    "--danger-soft": rgba(expense, dark ? 0.15 : 0.10),
    "--warn": warn,
    "--warn-soft": rgba(warn, dark ? 0.16 : 0.12),
    "--chart-expense": chart,
  }
  for (const [key, val] of Object.entries(vars)) {
    root.style.setProperty(key, val)
  }
}
