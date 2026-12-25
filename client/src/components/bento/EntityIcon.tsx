import type { CSSProperties } from "react"
import {
  ArrowLeftRight,
  Banknote,
  BookOpen,
  Briefcase,
  Bus,
  Car,
  Coffee,
  Coins,
  CreditCard,
  Dumbbell,
  Film,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  House,
  Landmark,
  Music,
  Package,
  PawPrint,
  Phone,
  Pill,
  Plane,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Stethoscope,
  Tag,
  TrendingUp,
  Tv,
  Utensils,
  Wallet,
  Wifi,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"

export const ICON_CATALOG: Array<{ name: string; label: string; Icon: typeof Tag }> = [
  { name: "utensils", label: "餐饮", Icon: Utensils },
  { name: "coffee", label: "咖啡", Icon: Coffee },
  { name: "shopping-bag", label: "购物", Icon: ShoppingBag },
  { name: "shopping-cart", label: "超市", Icon: ShoppingCart },
  { name: "car", label: "交通", Icon: Car },
  { name: "bus", label: "公交", Icon: Bus },
  { name: "fuel", label: "加油", Icon: Fuel },
  { name: "plane", label: "旅行", Icon: Plane },
  { name: "home", label: "居住", Icon: House },
  { name: "zap", label: "水电", Icon: Zap },
  { name: "wifi", label: "宽带", Icon: Wifi },
  { name: "phone", label: "话费", Icon: Phone },
  { name: "smartphone", label: "数码", Icon: Smartphone },
  { name: "shirt", label: "服饰", Icon: Shirt },
  { name: "stethoscope", label: "医疗", Icon: Stethoscope },
  { name: "pill", label: "药箱", Icon: Pill },
  { name: "heart", label: "健康", Icon: Heart },
  { name: "dumbbell", label: "运动", Icon: Dumbbell },
  { name: "gamepad-2", label: "娱乐", Icon: Gamepad2 },
  { name: "film", label: "电影", Icon: Film },
  { name: "music", label: "音乐", Icon: Music },
  { name: "book-open", label: "书籍", Icon: BookOpen },
  { name: "graduation-cap", label: "教育", Icon: GraduationCap },
  { name: "paw-print", label: "宠物", Icon: PawPrint },
  { name: "package", label: "快递", Icon: Package },
  { name: "tv", label: "订阅", Icon: Tv },
  { name: "sparkles", label: "精选", Icon: Sparkles },
  { name: "gift", label: "礼金", Icon: Gift },
  { name: "briefcase", label: "工资", Icon: Briefcase },
  { name: "trending-up", label: "理财", Icon: TrendingUp },
  { name: "wallet", label: "钱包", Icon: Wallet },
  { name: "banknote", label: "现金", Icon: Banknote },
  { name: "landmark", label: "银行", Icon: Landmark },
  { name: "credit-card", label: "信用", Icon: CreditCard },
  { name: "coins", label: "资产", Icon: Coins },
  { name: "transfer", label: "转账", Icon: ArrowLeftRight },
  { name: "tag", label: "其他", Icon: Tag },
]

const iconMap = Object.fromEntries(ICON_CATALOG.map((item) => [item.name, item.Icon]))

const aliases: Record<string, string> = {
  "🍜": "utensils",
  "🍔": "utensils",
  "🍽": "utensils",
  "🚗": "car",
  "🛍": "shopping-bag",
  "🛒": "shopping-cart",
  "🏠": "home",
  "💊": "pill",
  "☕": "coffee",
  "🎁": "gift",
  "💰": "coins",
  "💳": "credit-card",
  "💵": "banknote",
  "🏦": "landmark",
  "🎮": "gamepad-2",
  "💼": "briefcase",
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

const CATEGORY_TONES: Record<string, CategoryTone> = {
  utensils: "amber",
  coffee: "amber",
  car: "blue",
  bus: "blue",
  fuel: "blue",
  plane: "blue",
  home: "indigo",
  zap: "indigo",
  wifi: "indigo",
  phone: "indigo",
  smartphone: "indigo",
  "shopping-bag": "ochre",
  "shopping-cart": "ochre",
  shirt: "ochre",
  "paw-print": "ochre",
  package: "ochre",
  gift: "ochre",
  stethoscope: "rose",
  pill: "rose",
  heart: "rose",
  dumbbell: "rose",
  "gamepad-2": "purple",
  film: "purple",
  music: "purple",
  "book-open": "purple",
  "graduation-cap": "purple",
  tv: "purple",
  sparkles: "indigo",
  briefcase: "emerald",
  "trending-up": "emerald",
  wallet: "emerald",
  banknote: "amber",
  landmark: "indigo",
  coins: "amber",
  "credit-card": "purple",
  transfer: "blue",
  tag: "neutral",
}

function resolveHintTone(hint?: string): CategoryTone | undefined {
  if (!hint) return undefined
  return HINT_TONES.find(([re]) => re.test(hint))?.[1]
}

function resolveTone(name = "", hint?: string): CategoryTone {
  const fromHint = resolveHintTone(hint)
  if (fromHint) return fromHint
  const clean = name.replace(/\ufe0f/g, "")
  return CATEGORY_TONES[aliases[clean] || clean] || "neutral"
}

export function resolveSemanticColor(hint?: string, fallbackTone: CategoryTone = "neutral") {
  return `var(--tone-${resolveHintTone(hint) ?? fallbackTone})`
}

export function resolveIconColor(name?: string, hint?: string) {
  return `var(--tone-${resolveTone(name, hint)})`
}

export function resolveIconBg(name?: string, hint?: string) {
  return `var(--tone-${resolveTone(name, hint)}-bg)`
}

export function resolveIcon(name = "") {
  const clean = name.replace(/\ufe0f/g, "")
  return iconMap[aliases[clean] || clean] || Tag
}

export function EntityIcon({
  name,
  hint,
  size = "md",
  className,
}: {
  name?: string
  hint?: string
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const Icon = resolveIcon(name || "")
  const box = size === "sm" ? "h-8 w-8" : size === "lg" ? "h-11 w-11" : "h-9 w-9"
  const px = size === "sm" ? 15 : size === "lg" ? 20 : 17
  return (
    <span
      style={{ "--icon-tint": resolveIconColor(name, hint), "--icon-bg": resolveIconBg(name, hint) } as CSSProperties}
      className={cn("entity-icon inline-flex rounded-[var(--radius-slot)] shrink-0 items-center justify-center", box, className)}
    >
      <Icon size={px} strokeWidth={1.75} />
    </span>
  )
}
