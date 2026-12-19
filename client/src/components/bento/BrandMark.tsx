import { useApp } from "@/core"
import { cn } from "@/lib/utils"

export function BentoLogo({ className }: { className?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn("shrink-0 text-[var(--ink)]", className)}>
      <rect x="3" y="3.5" width="18" height="17" rx="5.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M9.5 3.5v17M9.5 12H21" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="15.25" cy="7.75" r="1.25" fill="currentColor" />
    </svg>
  )
}

export function BrandMark({ className }: { className?: string }) {
  const { prefs } = useApp()
  return (
    <strong className={cn("brand-mark", className)}>
      {prefs.brand_mode !== "text" && <BentoLogo />}
      {prefs.brand_mode !== "icon" && <span>{prefs.brand_title}</span>}
    </strong>
  )
}
