import { Tag } from "lucide-react"
import { ICON_CATALOG, ICON_GROUPS, type IconEntry, type IconGroup } from "./iconCatalogData"

export { ICON_CATALOG, ICON_GROUPS, type IconEntry, type IconGroup }

export interface ColorSwatch {
  id: string
  label: string
  hex: string
}

export const COLOR_SWATCHES: readonly ColorSwatch[] = [
  { id: "orange", label: "暖橙", hex: "#ea580c" },
  { id: "amber", label: "琥珀", hex: "#d97706" },
  { id: "rose", label: "玫红", hex: "#e11d48" },
  { id: "purple", label: "紫罗兰", hex: "#7c3aed" },
  { id: "indigo", label: "靛蓝", hex: "#4f46e5" },
  { id: "blue", label: "晴蓝", hex: "#2563eb" },
  { id: "cyan", label: "青蓝", hex: "#0891b2" },
  { id: "teal", label: "松石", hex: "#0d9488" },
  { id: "emerald", label: "翡翠", hex: "#059669" },
  { id: "stone", label: "石墨", hex: "#57534e" },
]

const swatchHex = Object.fromEntries(COLOR_SWATCHES.map((s) => [s.id, s.hex]))
const iconMap = Object.fromEntries(ICON_CATALOG.map((item) => [item.name, item.Icon]))

const aliases: Record<string, string> = {
  "🍜": "utensils", "🍔": "utensils", "🍽": "utensils",
  "🚗": "car", "🛍": "shopping-bag", "🛒": "shopping-cart",
  "🏠": "home", "💊": "pill", "☕": "coffee", "🎁": "gift",
  "💰": "coins", "💳": "credit-card", "💵": "banknote",
  "🏦": "landmark", "🎮": "gamepad-2", "💼": "briefcase",
}

export type CategoryTone = "amber" | "blue" | "indigo" | "ochre" | "rose" | "purple" | "emerald" | "neutral"

const HINT_TONES: ReadonlyArray<readonly [RegExp, CategoryTone]> = [
  [/微信|农行|农业|邮储|邮政|工资|奖金|理财|收益/, "emerald"],
  [/支付宝|花呗|借呗|建行|建设|交行|交通|浦发|兴业|民生|地铁|公交|打车|滴滴|高铁|机票|出行|停车|加油/, "blue"],
  [/招行|招商|工行|工商|中行|中国银行|中信|华夏|京东|白条|美团|医疗|医院|药|健身|运动|贷款|借条|欠款/, "rose"],
  [/咖啡|奶茶|饮品|电影|娱乐|游戏|会员|订阅|教育|书|信用卡|分期/, "purple"],
  [/购物|超市|日用|服饰|快递|淘宝|拼多多|宠物|礼金|光大|广发|平安/, "ochre"],
  [/餐|早饭|早餐|午饭|午餐|晚饭|晚餐|外卖|宵夜|水果|零食|买菜|现金|黄金/, "amber"],
  [/房租|房贷|水电|燃气|宽带|话费|物业|居住|数码/, "indigo"],
]

const GROUP_DEFAULT_TONE: Record<IconGroup, CategoryTone> = {
  "饮食": "amber",
  "出行": "blue",
  "购物": "ochre",
  "居家": "indigo",
  "数码": "indigo",
  "健康": "rose",
  "文教": "purple",
  "金融社交": "emerald",
}

const iconToneMap: Record<string, CategoryTone> = Object.fromEntries(
  ICON_CATALOG.map((item) => [item.name, item.name === "tag" ? "neutral" : GROUP_DEFAULT_TONE[item.group]]),
)

function resolveExplicitHex(color?: string): string | undefined {
  if (!color) return undefined
  const s = color.trim().toLowerCase()
  if (!s) return undefined
  if (swatchHex[s]) return swatchHex[s]
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  return undefined
}

function resolveHintTone(hint?: string): CategoryTone | undefined {
  if (!hint) return undefined
  return HINT_TONES.find(([re]) => re.test(hint))?.[1]
}

function resolveTone(name = "", hint?: string): CategoryTone {
  const fromHint = resolveHintTone(hint)
  if (fromHint) return fromHint
  const clean = name.replace(/\ufe0f/g, "")
  return iconToneMap[aliases[clean] || clean] || "neutral"
}

export function resolveSemanticColor(hint?: string, fallbackTone: CategoryTone = "neutral") {
  return `var(--tone-${resolveHintTone(hint) ?? fallbackTone})`
}

export function resolveIconColor(name?: string, hint?: string, color?: string) {
  const hex = resolveExplicitHex(color)
  if (hex) return hex
  return `var(--tone-${resolveTone(name, hint)})`
}

export function resolveIconBg(name?: string, hint?: string, color?: string) {
  const hex = resolveExplicitHex(color)
  if (hex) return `color-mix(in srgb, ${hex} 14%, transparent)`
  return `var(--tone-${resolveTone(name, hint)}-bg)`
}

export function resolveTagColors(color?: string) {
  const hex = resolveExplicitHex(color)
  if (!hex) return undefined
  return {
    color: hex,
    backgroundColor: `color-mix(in srgb, ${hex} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${hex} 28%, transparent)`,
  }
}

export function resolveIcon(name = "") {
  const clean = name.replace(/\ufe0f/g, "")
  return iconMap[aliases[clean] || clean] || Tag
}

export function searchIconCatalog(query: string, group?: IconGroup | "全部"): IconEntry[] {
  const q = query.trim().toLowerCase()
  return ICON_CATALOG.filter((item) => {
    if (group && group !== "全部" && item.group !== group) return false
    if (!q) return true
    return (
      item.label.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      (item.keywords?.toLowerCase().includes(q) ?? false)
    )
  })
}
