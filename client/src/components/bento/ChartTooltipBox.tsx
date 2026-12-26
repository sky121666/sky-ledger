import { useApp } from "@/core"
import { formatMoney } from "@/lib/utils"

export function ChartTooltipBox({ payload, label, position, bottom }: {
  payload: { name: string; value: number }[]
  label?: string
  position: number
  bottom: boolean
}) {
  const hidden = useApp().prefs.hide_amounts
  const offset = Math.min(1, Math.max(0, position)) * 100
  return (
    <div role="tooltip" className="pointer-events-none absolute z-10 w-max max-h-full max-w-full overflow-hidden rounded-[var(--radius-slot)] bg-[var(--card)] px-3 py-2 text-[12px] shadow-[var(--shadow-pop)]"
      style={{ left: `${offset}%`, transform: `translateX(-${offset}%)`, [bottom ? "bottom" : "top"]: 0 }}>
      {label && <div className="mb-1 font-medium text-[var(--muted)] tabular-nums">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 font-semibold text-[var(--ink)] tabular-nums">
          {entry.name && entry.name !== "v" && <span className="font-normal text-[var(--muted)]">{entry.name}</span>}
          <span>{hidden ? "••••" : formatMoney(entry.value)}</span>
        </div>
      ))}
    </div>
  )
}
