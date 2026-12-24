import { useMemo } from "react"
import { evalMoneyCents, formatMoney, useApp } from "@/core"
import { MobileExpressionControls } from "./MobileExpressionControls"

export function AmountFocalInput({
  highlighted,
  value,
  onChange,
}: {
  highlighted?: boolean
  value: string
  onChange: (value: string) => void
}) {
  const { prefs } = useApp()
  const preview = useMemo(() => {
    if (!/[+＋−－-]/.test(value.trimStart().slice(1))) return null
    try {
      return { ok: true as const, text: formatMoney(evalMoneyCents(value)) }
    } catch {
      return { ok: false as const, text: "算式无效" }
    }
  }, [value])

  return (
    <div className="min-w-0 rounded-[var(--radius-card)] bg-[var(--slot)]/55 px-3.5 py-2.5 ring-1 ring-transparent focus-within:bg-[var(--slot)]/85 focus-within:ring-[var(--edge-strong)] data-[highlighted=true]:bg-[var(--accent-soft)] motion-safe:transition-colors" data-highlighted={highlighted}>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[24px] font-medium text-[var(--muted)]">¥</span>
        <input
          inputMode="decimal"
          enterKeyHint="done"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0.00"
          aria-label="金额（元）"
          style={prefs.hide_amounts ? { WebkitTextSecurity: "disc" } as React.CSSProperties : undefined}
          className="w-full min-w-0 bg-transparent text-[40px] leading-[1.1] font-bold tracking-[-0.04em] tabular-nums text-[var(--ink)] outline-none placeholder:text-[var(--muted)]/45"
        />
      </div>
      <MobileExpressionControls value={value} onChange={onChange} />
      {preview && (
        <div
          className={`mt-1.5 inline-flex rounded-[var(--radius-chip)] px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ${
            preview.ok
              ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
              : "bg-[var(--danger-soft)] text-[var(--danger)]"
          }`}
        >
          {preview.ok ? `= ${prefs.hide_amounts ? "••••" : preview.text}` : preview.text}
        </div>
      )}
    </div>
  )
}
