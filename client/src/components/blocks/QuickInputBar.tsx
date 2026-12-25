import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { PenLine } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

export interface QuickInputBarProps {
  value: string
  onChange: (value: string) => void
  onSubmit: (text: string) => void
  placeholder?: string
  submitLabel?: string
  modes?: { id: string; label: string }[]
  mode?: string
  onModeChange?: (id: string) => void
  predictions?: { label: string; tone?: "accent" | "warn" | "neutral" }[]
  phrases?: string[]
  onSelectPhrase?: (phrase: string) => void
  disabled?: boolean
  ariaLabel?: string
  trailing?: ReactNode
  className?: string
}

export function QuickInputBar({
  value, onChange, onSubmit, placeholder = "例如：午餐 28 元", submitLabel = "记一笔",
  modes, mode, onModeChange, predictions, phrases, onSelectPhrase, disabled,
  ariaLabel = "一句话记账", trailing, className,
}: QuickInputBarProps) {
  const text = value.trim()
  const open = !!predictions?.length
  const grid = useRef<HTMLDivElement>(null)
  const [lastPredictions, setLastPredictions] = useState(predictions)
  useLayoutEffect(() => {
    if (open) return setLastPredictions(predictions)
    const animations = grid.current?.getAnimations?.()
    if (!animations?.length) return setLastPredictions(undefined)
    let cancelled = false
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (!cancelled) setLastPredictions(undefined)
    })
    return () => { cancelled = true }
  }, [open, predictions])
  const badges = open ? predictions : lastPredictions
  return (
    <div className={cn("min-w-0 text-sm text-[var(--ink)] tabular-nums", className)}>
      <form
        className="flex items-center gap-2 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-1.5 pl-3 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]"
        onSubmit={(event) => {
          event.preventDefault()
          if (!disabled && text) onSubmit(text)
        }}
      >
        <PenLine aria-hidden size={16} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" />
        {!!modes?.length && (
          <div className="flex max-w-[38%] shrink-0 overflow-x-auto rounded-[8px] bg-[var(--slot)] p-0.5">
            {modes.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                disabled={disabled}
                onClick={() => onModeChange?.(id)}
                className="shrink-0 rounded-[6px] px-2 py-1 text-xs text-[var(--ink-secondary)] outline-offset-[-2px] aria-pressed:bg-[var(--card)] aria-pressed:text-[var(--accent-ink)]"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <input
          type="text"
          aria-label={ariaLabel}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent py-1 text-base outline-none placeholder:text-[var(--muted)] md:text-sm"
        />
        {trailing}
        <button
          type="submit"
          aria-label={submitLabel}
          disabled={disabled || !text}
          className={cn(
            "shrink-0 rounded-[8px] py-2 font-medium cursor-pointer transition-[transform,translate,scale,background-color,opacity,color,padding] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.97]",
            !text
              ? "bg-transparent px-2 text-[var(--muted)] disabled:opacity-35"
              : "bg-[var(--accent-soft)] px-3 text-[var(--accent-ink)] disabled:opacity-50",
          )}
        >
          {submitLabel === "快速记账" ? "记账" : submitLabel}
        </button>
      </form>
      <div ref={grid} className="collapse-grid motion-reduce:transition-none" data-open={open} inert={!open} aria-hidden={!open}>
        <div className="collapse-grid-inner">
          <div className="flex flex-wrap gap-1.5 pt-2" aria-live="polite">
            {badges?.map(({ label, tone }, index) => (
              <Badge key={index} tone={tone} className="max-w-full whitespace-normal wrap-anywhere">{label}</Badge>
            ))}
          </div>
        </div>
      </div>
      {!text && !!phrases?.length && (
        <div className="flex gap-1.5 overflow-x-auto pt-2">
          {phrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              disabled={disabled}
              onClick={() => onSelectPhrase?.(phrase)}
              className="shrink-0 rounded-full bg-[var(--slot)] px-3 py-1 text-xs text-[var(--ink-secondary)] outline-offset-[-2px] cursor-pointer transition-[transform,translate,scale,background-color,opacity] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.97] hover:bg-[var(--slot-hover)]"
            >
              {phrase}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
