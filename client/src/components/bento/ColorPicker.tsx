import { useState } from "react"
import { Check, Palette, RotateCcw } from "lucide-react"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui"
import { COLOR_SWATCHES } from "./EntityIcon"

export function ColorPicker({
  value = "",
  onChange,
  ariaLabel = "选择颜色",
}: {
  value?: string
  onChange: (color: string) => void
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const normalized = value.trim().toLowerCase()
  const matched = COLOR_SWATCHES.find((s) => s.id === normalized || s.hex === normalized)
  const dotHex = matched?.hex ?? (/^#[0-9a-f]{6}$/.test(normalized) ? normalized : undefined)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          title={matched?.label || (dotHex ? dotHex : "默认配色")}
          className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--edge)] bg-[var(--slot)] text-[var(--ink-secondary)] transition-colors outline-none hover:border-[var(--edge-strong)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] max-md:h-11 max-md:w-11"
        >
          {dotHex ? (
            <span className="h-4.5 w-4.5 rounded-full ring-2 ring-[var(--card)]" style={{ backgroundColor: dotHex }} />
          ) : (
            <Palette size={16} strokeWidth={1.75} />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" onOpenAutoFocus={(e) => e.preventDefault()} className="w-[236px] p-3">
        <div className="mb-2 flex items-center justify-between text-[12px] text-[var(--muted)]">
          <span>选择颜色</span>
          {value && (
            <button
              type="button"
              onClick={() => { onChange(""); setOpen(false) }}
              className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--ink)]"
            >
              <RotateCcw size={11} />默认
            </button>
          )}
        </div>
        <div className="grid grid-cols-5 gap-2">
          {COLOR_SWATCHES.map((swatch) => {
            const active = normalized === swatch.id || normalized === swatch.hex
            return (
              <button
                key={swatch.id}
                type="button"
                title={swatch.label}
                aria-label={swatch.label}
                onClick={() => { onChange(swatch.id); setOpen(false) }}
                style={{ backgroundColor: swatch.hex }}
                className={cn(
                  "flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-white transition-transform hover:scale-105",
                  active && "ring-2 ring-[var(--ink)] ring-offset-2 ring-offset-[var(--card)]",
                )}
              >
                {active && <Check size={13} strokeWidth={2.5} />}
              </button>
            )
          })}
        </div>
        <label className="mt-2.5 flex cursor-pointer items-center justify-between rounded-lg border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-1.5 text-[12px] text-[var(--ink-secondary)] hover:border-[var(--edge-strong)]">
          <span>自定义色值</span>
          <input
            type="color"
            aria-label="自定义颜色"
            value={dotHex ?? "#2563eb"}
            onChange={(e) => onChange(e.target.value.toLowerCase())}
            className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>
      </PopoverContent>
    </Popover>
  )
}
