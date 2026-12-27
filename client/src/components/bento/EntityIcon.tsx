import type { CSSProperties } from "react"
import { cn } from "@/lib/utils"
import { resolveIcon, resolveIconBg, resolveIconColor } from "./iconCatalog"

export {
  COLOR_SWATCHES,
  ICON_CATALOG,
  ICON_GROUPS,
  resolveIcon,
  resolveIconBg,
  resolveIconColor,
  resolveSemanticColor,
  resolveTagColors,
  searchIconCatalog,
  type CategoryTone,
  type ColorSwatch,
  type IconEntry,
  type IconGroup,
} from "./iconCatalog"

export function EntityIcon({
  name,
  hint,
  color,
  size = "md",
  className,
}: {
  name?: string
  hint?: string
  color?: string
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const Icon = resolveIcon(name || "")
  const box = size === "sm" ? "h-8 w-8" : size === "lg" ? "h-11 w-11" : "h-9 w-9"
  const px = size === "sm" ? 15 : size === "lg" ? 20 : 17
  return (
    <span
      style={{ "--icon-tint": resolveIconColor(name, hint, color), "--icon-bg": resolveIconBg(name, hint, color) } as CSSProperties}
      className={cn("entity-icon inline-flex rounded-[var(--radius-slot)] shrink-0 items-center justify-center", box, className)}
    >
      <Icon size={px} strokeWidth={1.75} />
    </span>
  )
}
