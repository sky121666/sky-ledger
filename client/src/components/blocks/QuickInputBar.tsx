import type { ReactNode } from "react"
import { Sparkles } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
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
  const reducedMotion = useReducedMotion()
  const skipAnimation = reducedMotion || typeof Element === "undefined" || !Element.prototype.animate
  const badges = !!predictions?.length && (
    <div className="flex flex-wrap gap-1.5 pt-2" aria-live="polite">
      {predictions.map(({ label, tone }, index) => (
        <Badge key={index} tone={tone} className="max-w-full whitespace-normal wrap-anywhere">{label}</Badge>
      ))}
    </div>
  )
  return (
    <div className={cn("min-w-0 text-sm text-[var(--ink)] tabular-nums", className)}>
      <form
        className="flex items-center gap-2 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-1.5 pl-3 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]"
        onSubmit={(event) => {
          event.preventDefault()
          if (!disabled && text) onSubmit(text)
        }}
      >
        <Sparkles aria-hidden size={17} strokeWidth={1.75} className="shrink-0 text-[var(--accent)]" />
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
          disabled={disabled || !text}
          className="shrink-0 rounded-[8px] bg-[var(--accent-soft)] px-3 py-2 font-medium text-[var(--accent-ink)] cursor-pointer transition-[transform,translate,scale,background-color,opacity] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.97] disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </form>
      {skipAnimation ? badges : (
        <AnimatePresence initial={false}>
          {badges && (
            <motion.div
              className="overflow-hidden"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {badges}
            </motion.div>
          )}
        </AnimatePresence>
      )}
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
