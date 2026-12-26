import { ChevronRight, Eye, LayoutGrid, Palette, Sparkles } from "lucide-react"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Switch } from "@/components/ui"
import { useApp } from "@/core"
import { useIsRailViewport } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import type { ColorMode, ColorTheme } from "@/types/api"
import { ThemePresetGrid } from "./ThemePresetGrid"
import { ThemePreviewStrip } from "./ThemePreviewStrip"

export type SettingsSection = "theme" | "brand" | "layout" | "ai-provider" | "ai-auto" | "backup" | "account" | "server"

const MODE_OPTIONS: Array<{ value: ColorMode; label: string; chipClass: string }> = [
  { value: "light", label: "浅色", chipClass: "bg-[#f5f6f8] border-slate-900/20" },
  { value: "dark", label: "深色", chipClass: "bg-[#121620] border-white/25" },
  { value: "system", label: "跟随系统", chipClass: "bg-[linear-gradient(135deg,#f5f6f8_50%,#121620_50%)] border-slate-400/40" },
]

const BRAND_MODE_LABELS = { both: "图文", icon: "仅图", text: "仅字" } as const
const rowBtn = "flex min-h-[50px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-slot)] border-t border-[var(--edge)] bg-transparent px-1 py-2.5 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
const iconBox = "grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]"

export function AppearanceBentoCard({ onOpen }: { onOpen: (section: SettingsSection) => void }) {
  const { prefs, update } = useApp()
  const isRailViewport = useIsRailViewport()
  const activeTheme = prefs.color_theme
  const layoutTitle = isRailViewport ? "卡片与导航布局" : "首页与卡片样式"
  const layoutSummary = `${prefs.bento_widgets.length} 卡${isRailViewport ? ` · ${prefs.nav_mode === "rail" ? "侧栏" : "顶部"}` : ""}`
  const studioSummary = activeTheme && (activeTheme.id === "custom" || activeTheme.id === "ai")
    ? activeTheme.name
    : (prefs.ai_enabled !== false ? "AI 生成 · 6 色自定义" : "6 色自定义")

  function handleSelectPreset(next: ColorTheme | null) {
    if (!next) {
      update({ color_theme: null, accent: "emerald" })
      return
    }
    update({ color_theme: next, accent: next.accent as `#${string}` })
  }

  return (
    <BentoCard title="全端统一主题" action={<Badge tone="accent">全端同步</Badge>}>
      <ThemePreviewStrip hideAmounts={prefs.hide_amounts} />

      <div className="border-t border-[var(--edge)] py-3">
        <div className="mb-2 text-[12.5px] font-semibold text-[var(--ink)]">明暗外观</div>
        <div className="grid grid-cols-3 gap-2">
          {MODE_OPTIONS.map(({ value, label, chipClass }) => {
            const active = prefs.color_mode === value
            return (
              <button
                key={value} type="button" aria-pressed={active} onClick={() => update({ color_mode: value })}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-slot)] border px-2 py-2 text-[12.5px] whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-ink)]"
                    : "border-[var(--edge)] bg-[var(--slot)]/70 font-medium text-[var(--ink-secondary)] [@media(hover:hover)]:hover:bg-[var(--slot)]",
                )}
              >
                <span aria-hidden className={cn("size-3.5 shrink-0 rounded-[4px] border", chipClass)} />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="border-t border-[var(--edge)] py-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--ink)]">颜色主题</span>
          <Badge tone="neutral">{activeTheme?.name ?? "默认翡翠"}</Badge>
        </div>
        <ThemePresetGrid activeTheme={activeTheme} onSelect={handleSelectPreset} />
      </div>

      <button type="button" onClick={() => onOpen("theme")} className={rowBtn}>
        <span className="flex min-w-0 items-center gap-3">
          <span className={iconBox}><Sparkles size={16} strokeWidth={1.75} /></span>
          <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">主题工坊</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--muted)]">
          <span className="max-w-[140px] truncate">{studioSummary}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
      </button>

      <CleanRow className="border-t border-[var(--edge)] px-1" icon={<span className={iconBox}><Eye size={16} strokeWidth={1.75} /></span>} title="隐藏金额">
        <Switch aria-label="隐藏金额" checked={prefs.hide_amounts} onCheckedChange={(hide_amounts) => update({ hide_amounts })} />
      </CleanRow>

      <button type="button" onClick={() => onOpen("brand")} className={rowBtn}>
        <span className="flex min-w-0 items-center gap-3">
          <span className={iconBox}><Palette size={16} strokeWidth={1.75} /></span>
          <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">品牌与图标</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--muted)]">
          <span className="max-w-[120px] truncate">{prefs.brand_title || "sky账本"}</span>
          <span>· {BRAND_MODE_LABELS[prefs.brand_mode]}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
      </button>

      <button type="button" onClick={() => onOpen("layout")} className={rowBtn}>
        <span className="flex min-w-0 items-center gap-3">
          <span className={iconBox}><LayoutGrid size={16} strokeWidth={1.75} /></span>
          <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">{layoutTitle}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--muted)]">
          <span>{layoutSummary}</span>
          <ChevronRight size={15} aria-hidden />
        </span>
      </button>
    </BentoCard>
  )
}
