import { Check } from "lucide-react"
import { DEFAULT_THEME_PREVIEW, THEME_PRESETS } from "@/lib/colorTheme"
import { cn } from "@/lib/utils"
import type { ColorTheme } from "@/types/api"

interface PresetCardItem {
  id: string
  name: string
  subtitle: string
  palette: ColorTheme
  isDefault?: boolean
}

const ITEMS: readonly PresetCardItem[] = [
  { id: "default", name: "默认翡翠", subtitle: "中性石板 · 经典对比", palette: DEFAULT_THEME_PREVIEW, isDefault: true },
  ...THEME_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    subtitle: preset.subtitle,
    palette: {
      id: preset.id,
      name: preset.name,
      surface_tint: preset.surface_tint,
      accent: preset.accent,
      income: preset.income,
      expense: preset.expense,
      warn: preset.warn,
      chart: preset.chart,
    },
  })),
]

export function ThemePresetGrid({
  activeTheme,
  onSelect,
}: {
  activeTheme?: ColorTheme | null
  onSelect: (theme: ColorTheme | null) => void
}) {
  const activeId = activeTheme?.id ?? "default"

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {ITEMS.map((item) => {
        const active = item.isDefault ? !activeTheme : activeId === item.id
        const swatches = [
          item.palette.surface_tint,
          item.palette.accent,
          item.palette.income,
          item.palette.expense,
        ]
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            aria-label={`主题：${item.name}`}
            onClick={() => onSelect(item.isDefault ? null : item.palette)}
            className={cn(
              "group flex cursor-pointer flex-col gap-1.5 rounded-[var(--radius-slot)] border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              active
                ? "border-[var(--accent)] bg-[var(--accent-soft)]/70"
                : "border-[var(--edge)] bg-[var(--slot)]/60 [@media(hover:hover)]:hover:bg-[var(--slot)]",
            )}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1" aria-hidden="true">
                {swatches.map((hex, idx) => (
                  <span
                    key={idx}
                    className="size-3.5 rounded-full ring-1 ring-black/10"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              {active && (
                <span className="grid size-4 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--on)]">
                  <Check size={10} strokeWidth={2.6} aria-hidden />
                </span>
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-semibold text-[var(--ink)]">{item.name}</div>
              <div className="truncate text-[11px] text-[var(--muted)]">{item.subtitle}</div>
            </div>
          </button>
        )
      })}
    </div>
  )
}
