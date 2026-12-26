import type { AccentName } from "@/types/core"

export interface AccentPreset {
  id: string
  value: AccentName
  hex: string
  label: string
  mono?: boolean
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: "emerald", value: "emerald", hex: "#0f766e", label: "翡翠" },
  { id: "indigo", value: "indigo", hex: "#4f46e5", label: "靛蓝" },
  { id: "blue", value: "#2563eb", hex: "#2563eb", label: "钴蓝" },
  { id: "amber", value: "#d97706", hex: "#d97706", label: "琥珀" },
  { id: "rose", value: "#e11d48", hex: "#e11d48", label: "玫红" },
  { id: "mono", value: "mono", hex: "#18181b", label: "极简单色", mono: true },
]

const CUSTOM_HEX_RE = /^#[0-9a-f]{6}$/
const PRESET_NAMES = new Set(["emerald", "indigo", "mono"])
const CUSTOM_VAR_KEYS = ["--accent", "--accent-soft", "--accent-ink", "--on"] as const

export function isValidAccent(value: unknown): value is AccentName {
  return typeof value === "string" && (PRESET_NAMES.has(value) || CUSTOM_HEX_RE.test(value))
}

export function resolveAccentHex(accent: string): string | null {
  if (accent === "mono") return null
  if (accent === "emerald") return "#0f766e"
  if (accent === "indigo") return "#4f46e5"
  return CUSTOM_HEX_RE.test(accent) ? accent : "#0f766e"
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function mixHex(hex: string, target: string, ratio: number): string {
  const a = hexToRgb(hex)
  const b = hexToRgb(target)
  const merged = a.map((v, i) => Math.round(v * (1 - ratio) + b[i] * ratio))
  return "#" + merged.map((v) => v.toString(16).padStart(2, "0")).join("")
}

const ON_DARK = "#0c0f14"
const ON_LIGHT = "#ffffff"
const ON_DARK_LUM = relativeLuminance(hexToRgb(ON_DARK))
const ON_LIGHT_LUM = 1

export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexToRgb(hexA))
  const lb = relativeLuminance(hexToRgb(hexB))
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export function pickOnColor(hex: string): "#0c0f14" | "#ffffff" {
  const lum = relativeLuminance(hexToRgb(hex))
  const lightCr = (ON_LIGHT_LUM + 0.05) / (lum + 0.05)
  const darkCr = (lum + 0.05) / (ON_DARK_LUM + 0.05)
  return darkCr > lightCr ? ON_DARK : ON_LIGHT
}

export function accentContrastLabel(accent: string): string {
  if (accent === "mono") return "单色对比"
  const hex = resolveAccentHex(accent)
  if (!hex) return "自动对比"
  return pickOnColor(hex) === ON_DARK ? "深字适配" : "白字适配"
}

export function applyAccentVars(root: HTMLElement, accent: string, dark: boolean): void {
  if (!CUSTOM_HEX_RE.test(accent)) {
    for (const key of CUSTOM_VAR_KEYS) root.style.removeProperty(key)
    return
  }
  const baseRgb = hexToRgb(accent)
  const baseLum = relativeLuminance(baseRgb)
  const resolved = dark && baseLum < 0.14 ? mixHex(accent, "#ffffff", 0.25) : accent
  const resolvedRgb = hexToRgb(resolved)
  const resolvedLum = relativeLuminance(resolvedRgb)
  const on = pickOnColor(resolved)
  const ink = dark
    ? (resolvedLum < 0.28 ? mixHex(resolved, "#ffffff", 0.38) : resolved)
    : (baseLum > 0.35 ? mixHex(accent, "#0f172a", 0.34) : accent)
  const soft = `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, ${dark ? 0.16 : 0.11})`
  root.style.setProperty("--accent", resolved)
  root.style.setProperty("--on", on)
  root.style.setProperty("--accent-ink", ink)
  root.style.setProperty("--accent-soft", soft)
}
