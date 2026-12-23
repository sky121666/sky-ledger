import { Sparkles } from "lucide-react"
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
  className?: string
}

export function QuickInputBar({
  value, onChange, onSubmit, placeholder = "例如：午餐 28 元", submitLabel = "记一笔",
  modes, mode, onModeChange, predictions, phrases, onSelectPhrase, disabled,
  ariaLabel = "一句话记账", className,
}: QuickInputBarProps) {
  const text = value.trim()
  return (
    <div className={cn("min-w-0 space-y-2 text-sm text-[var(--ink)] tabular-nums", className)}>
      <form
        className="flex items-center gap-2 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-1.5 pl-3 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]"
        onSubmit={(event) => {
          event.preventDefault()
          if (!disabled && text) onSubmit(text)
        }}
      >
        <Sparkles aria-hidden size={17} strokeWidth={1.75} className="shrink-0 text-[var(--accent)]" />
        {!!modes?.length && (
          <div className="flex max-w-[38%] shrink-0 overflow-x-auto rounded-[var(--radius-slot)] bg-[var(--slot)] p-0.5">
            {modes.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                disabled={disabled}
                onClick={() => onModeChange?.(id)}
                className="shrink-0 rounded-[var(--radius-chip)] px-2 py-1 text-xs text-[var(--ink-secondary)] outline-offset-[-2px] aria-pressed:bg-[var(--card)] aria-pressed:text-[var(--accent-ink)]"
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
        <button
          type="submit"
          disabled={disabled || !text}
          className="shrink-0 rounded-[var(--radius-slot)] bg-[var(--accent-soft)] px-3 py-2 font-medium text-[var(--accent-ink)] disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </form>
      {!!predictions?.length && (
        <div className="flex flex-wrap gap-1.5" aria-live="polite">
          {predictions.map(({ label, tone }, index) => (
            <Badge key={index} tone={tone} className="max-w-full whitespace-normal wrap-anywhere">{label}</Badge>
          ))}
        </div>
      )}
      {!text && !!phrases?.length && (
        <div className="flex gap-1.5 overflow-x-auto">
          {phrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              disabled={disabled}
              onClick={() => onSelectPhrase?.(phrase)}
              className="shrink-0 rounded-full bg-[var(--slot)] px-3 py-1 text-xs text-[var(--ink-secondary)] outline-offset-[-2px] hover:bg-[var(--slot-hover)]"
            >
              {phrase}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
