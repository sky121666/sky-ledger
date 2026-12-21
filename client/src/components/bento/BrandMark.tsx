import {
  BookOpen,
  Coins,
  CreditCard,
  Heart,
  House,
  Landmark,
  PiggyBank,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
} from "lucide-react"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import { resolveIcon } from "./EntityIcon"

export const BRAND_PRESET_ICONS: Array<{ name: string; label: string; Icon?: typeof Wallet }> = [
  { name: "bento", label: "默认账本" },
  { name: "wallet", label: "钱包", Icon: Wallet },
  { name: "piggy-bank", label: "储蓄", Icon: PiggyBank },
  { name: "book-open", label: "账册", Icon: BookOpen },
  { name: "coins", label: "金币", Icon: Coins },
  { name: "landmark", label: "银行", Icon: Landmark },
  { name: "credit-card", label: "卡包", Icon: CreditCard },
  { name: "trending-up", label: "资产", Icon: TrendingUp },
  { name: "shield-check", label: "私库", Icon: ShieldCheck },
  { name: "sparkles", label: "智能", Icon: Sparkles },
  { name: "home", label: "家庭", Icon: House },
  { name: "heart", label: "生活", Icon: Heart },
]

const presetMap = new Map(BRAND_PRESET_ICONS.filter((i) => i.Icon).map((i) => [i.name, i.Icon!]))

export function BentoLogo({ className }: { className?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn("shrink-0 text-current", className)}>
      <rect x="3" y="3.5" width="18" height="17" rx="5.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M9.5 3.5v17M9.5 12H21" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="15.25" cy="7.75" r="1.25" fill="currentColor" />
    </svg>
  )
}

export function BrandIconGlyph({
  icon = "bento",
  size = 24,
  framed = true,
  className,
}: {
  icon?: string
  size?: number
  framed?: boolean
  className?: string
}) {
  const clean = icon?.trim() || "bento"
  if (clean === "bento") {
    return <BentoLogo className={cn(framed && "text-[var(--ink)]", className)} />
  }
  if (clean.startsWith("data:image/")) {
    return (
      <img
        src={clean}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={cn(
          "shrink-0 object-cover",
          framed && "rounded-[7px] border border-[var(--edge)] shadow-[var(--shadow-key)]",
          className,
        )}
      />
    )
  }
  const Icon = presetMap.get(clean) || resolveIcon(clean)
  if (!framed) {
    return <Icon size={size} className={cn("shrink-0", className)} />
  }
  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[7px] border border-[var(--edge-strong)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-key)]",
        className,
      )}
    >
      <Icon size={Math.max(13, Math.round(size * 0.6))} />
    </span>
  )
}

export function BrandMark({ className, collapsed = false }: { className?: string; collapsed?: boolean }) {
  const { prefs } = useApp()
  if (collapsed) {
    if (prefs.brand_mode === "text") {
      const firstChar = Array.from((prefs.brand_title || "S").trim())[0] || "S"
      return (
        <span
          aria-label={prefs.brand_title}
          className={cn(
            "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--edge-strong)] bg-[var(--card)] text-[13px] font-bold text-[var(--ink)] shadow-[var(--shadow-key)]",
            className,
          )}
        >
          {firstChar}
        </span>
      )
    }
    return <BrandIconGlyph icon={prefs.brand_icon} className={className} />
  }
  return (
    <strong className={cn("brand-mark", className)}>
      {prefs.brand_mode !== "text" && <BrandIconGlyph icon={prefs.brand_icon} />}
      {prefs.brand_mode !== "icon" && <span>{prefs.brand_title}</span>}
    </strong>
  )
}
