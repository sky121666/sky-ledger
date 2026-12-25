import { useEffect, useRef, useState } from "react"
import { Check, ChevronRight, Eye, LayoutGrid, Palette } from "lucide-react"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Switch } from "@/components/ui"
import { useApp } from "@/core"
import { ACCENT_PRESETS, accentContrastLabel, applyAccentVars, isValidAccent, resolveAccentHex } from "@/lib/accentTheme"
import { useIsRailViewport } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import type { AccentName, ColorMode } from "@/types/api"
import { ThemePreviewStrip } from "./ThemePreviewStrip"

export type SettingsSection = "brand" | "layout" | "ai-provider" | "ai-auto" | "backup" | "account" | "server"

const MODE_OPTIONS: Array<{ value: ColorMode; label: string; chipClass: string }> = [
  { value: "light", label: "浅色", chipClass: "bg-[#f5f6f8] border-slate-900/20" },
  { value: "dark", label: "深色", chipClass: "bg-[#121620] border-white/25" },
  { value: "system", label: "跟随系统", chipClass: "bg-[linear-gradient(135deg,#f5f6f8_50%,#121620_50%)] border-slate-400/40" },
]

const BRAND_MODE_LABELS = { both: "图文", icon: "仅图", text: "仅字" } as const
const rowBtn = "flex min-h-[50px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-slot)] border-t border-[var(--edge)] bg-transparent px-1 py-2.5 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
const iconBox = "grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]"
const dotRing = "ring-2 ring-[var(--card)] ring-offset-2 ring-offset-[var(--accent)]"

export function AppearanceBentoCard({ onOpen }: { onOpen: (section: SettingsSection) => void }) {
  const { prefs, update } = useApp()
  const isRailViewport = useIsRailViewport()
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingHexRef = useRef<AccentName | null>(null)
  const currentHex = resolveAccentHex(prefs.accent) ?? "#0d9488"
  const [hexDraft, setHexDraft] = useState(prefs.accent === "mono" ? "mono" : currentHex.slice(1))
  const [previewAccent, setPreviewAccent] = useState<string>(prefs.accent)

  useEffect(() => {
    setHexDraft(prefs.accent === "mono" ? "mono" : (resolveAccentHex(prefs.accent) ?? "#0d9488").slice(1))
    setPreviewAccent(prefs.accent)
  }, [prefs.accent])
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current) }, [])

  const isDark = () => typeof document !== "undefined" ? document.documentElement.dataset.dark === "true" : prefs.color_mode === "dark"
  const isCustomActive = previewAccent !== "mono" && !ACCENT_PRESETS.some((p) => !p.mono && (p.value === previewAccent || p.hex === previewAccent))

  function flushColorPicker() {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    const pending = pendingHexRef.current
    if (pending && pending !== prefs.accent) { pendingHexRef.current = null; update({ accent: pending }) }
  }

  function handleColorPick(raw: string) {
    const normalized = raw.toLowerCase()
    if (!isValidAccent(normalized)) return
    setHexDraft(normalized.slice(1))
    setPreviewAccent(normalized)
    if (typeof document !== "undefined") applyAccentVars(document.documentElement, normalized, isDark())
    pendingHexRef.current = normalized
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flushColorPicker, 180)
  }

  function handleHexInput(raw: string) {
    const cleaned = raw.replace(/[^0-9a-fA-F]/g, "").slice(0, 6).toLowerCase()
    setHexDraft(cleaned)
    if (cleaned.length !== 6) return
    const next = `#${cleaned}` as AccentName
    setPreviewAccent(next)
    if (typeof document !== "undefined") applyAccentVars(document.documentElement, next, isDark())
    pendingHexRef.current = null
    if (timerRef.current) clearTimeout(timerRef.current)
    update({ accent: next })
  }

  const layoutTitle = isRailViewport ? "卡片与导航布局" : "首页与卡片样式"
  const layoutSummary = `${prefs.bento_widgets.length} 卡${isRailViewport ? ` · ${prefs.nav_mode === "rail" ? "侧栏" : "顶部"}` : ""}`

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
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--ink)]">主题主色</span>
          <div className="flex items-center gap-1.5">
            <label className="inline-flex h-6 items-center gap-0.5 rounded-[6px] border border-[var(--edge)] bg-[var(--slot)] px-1.5 font-mono text-[11.5px] text-[var(--ink)]">
              <span aria-hidden className="text-[var(--muted)]">#</span>
              <input
                type="text" aria-label="自定义主色 HEX" maxLength={6} value={hexDraft}
                onChange={(e) => handleHexInput(e.target.value)}
                onBlur={() => { if (hexDraft !== "mono" && hexDraft.length !== 6) setHexDraft(prefs.accent === "mono" ? "mono" : currentHex.slice(1)) }}
                className="w-[52px] border-0 bg-transparent p-0 text-[11.5px] text-[var(--ink)] lowercase outline-none"
              />
            </label>
            <Badge tone="neutral">{accentContrastLabel(previewAccent)}</Badge>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          {ACCENT_PRESETS.map((preset) => {
            const active = preset.mono ? previewAccent === "mono" : previewAccent === preset.value || previewAccent === preset.hex
            const background = preset.mono ? "linear-gradient(135deg,#0f172a 50%,#cbd5e1 50%)" : preset.hex
            return (
              <button
                key={preset.id} type="button" title={preset.label} aria-label={`主色：${preset.label}`} aria-pressed={active}
                onClick={() => {
                  pendingHexRef.current = null
                  if (timerRef.current) clearTimeout(timerRef.current)
                  setPreviewAccent(preset.value)
                  update({ accent: preset.value })
                }}
                style={{ background, color: "#ffffff" }}
                className={cn("grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border-0 transition-transform motion-safe:hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]", active && dotRing)}
              >
                {active && <Check size={14} strokeWidth={2.6} aria-hidden />}
              </button>
            )
          })}
          <label
            title="自定义任意主色"
            className={cn("relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-full bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ec4899,#ef4444)] transition-transform motion-safe:hover:scale-105", isCustomActive && dotRing)}
          >
            <input
              type="color" aria-label="自定义主题主色"
              value={isValidAccent(previewAccent) && previewAccent.startsWith("#") ? previewAccent : currentHex}
              onChange={(e) => handleColorPick(e.target.value)} onBlur={flushColorPicker}
              className="absolute -inset-2 h-12 w-12 cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>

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
