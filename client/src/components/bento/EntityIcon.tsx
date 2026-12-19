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
  PawPrint,
  Phone,
  Pill,
  Plane,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Stethoscope,
  Tag,
  TrendingUp,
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

export function resolveIcon(name = "") {
  const clean = name.replace(/\ufe0f/g, "")
  return iconMap[aliases[clean] || clean] || Tag
}

export function EntityIcon({
  name,
  size = "md",
  className,
}: {
  name?: string
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const Icon = resolveIcon(name || "")
  const box = size === "sm" ? "h-8 w-8 rounded-[10px]" : size === "lg" ? "h-11 w-11 rounded-[14px]" : "h-9 w-9 rounded-[11px]"
  const px = size === "sm" ? 15 : size === "lg" ? 20 : 17
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center border border-[var(--edge)] bg-[var(--slot)] text-[var(--ink)]",
        box,
        className,
      )}
    >
      <Icon size={px} />
    </span>
  )
}
