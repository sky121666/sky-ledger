import {
  Banknote,
  Wallet,
  Landmark,
  CreditCard,
  Car,
  Utensils,
  ShoppingBag,
  House,
  Stethoscope,
  Gamepad2,
  GraduationCap,
  Coffee,
  Briefcase,
  Gift,
  TrendingUp,
  Tag,
  ArrowLeftRight,
  Bus,
  Heart,
  Pill,
  Plane,
  Smartphone,
  Shirt,
  Coins,
} from "lucide-react"
const icons: Record<string, typeof Tag> = {
  banknote: Banknote,
  wallet: Wallet,
  landmark: Landmark,
  "credit-card": CreditCard,
  car: Car,
  utensils: Utensils,
  "shopping-bag": ShoppingBag,
  home: House,
  stethoscope: Stethoscope,
  "gamepad-2": Gamepad2,
  "graduation-cap": GraduationCap,
  coffee: Coffee,
  briefcase: Briefcase,
  gift: Gift,
  "trending-up": TrendingUp,
  transfer: ArrowLeftRight,
  bus: Bus,
  heart: Heart,
  pill: Pill,
  plane: Plane,
  smartphone: Smartphone,
  shirt: Shirt,
  coins: Coins,
}
const aliases: Record<string, string> = {
  "🍜": "utensils",
  "🍔": "utensils",
  "🍽": "utensils",
  "🚗": "car",
  "🛍": "shopping-bag",
  "🛒": "shopping-bag",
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
  return icons[aliases[name.replace(/\ufe0f/g, "")] || name] || Tag
}
export function EntityIcon({ name }: { name?: string }) {
  const Icon = resolveIcon(name || undefined)
  return (
    <span className="entity">
      <Icon />
    </span>
  )
}
