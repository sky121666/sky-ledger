import type { ReactNode } from "react"
import { Card, CardHeader, CardTitle, Tip } from "@/components/ui"
import { cn } from "@/lib/utils"
import { formatBlockMoney } from "./formatBlockMoney"

export interface TrackerDay {
  day: number
  date: string
  expenseCents: number
  incomeCents?: number
  count?: number
  future?: boolean
  selected?: boolean
}

export interface SpendingTrackerProps {
  title?: ReactNode
  subtitle?: ReactNode
  days: TrackerDay[]
  highThresholdCents?: number
  hidden?: boolean
  onSelectDay?: (day: TrackerDay) => void
  action?: ReactNode
  className?: string
}

export function SpendingTracker({
  title, subtitle, days, highThresholdCents, hidden, onSelectDay, action, className,
}: SpendingTrackerProps) {
  const spent = days.filter(d => !d.future && d.expenseCents > 0)
  const threshold = highThresholdCents ?? (spent.length
    ? spent.reduce((sum, d) => sum + d.expenseCents, 0) * 13 / (spent.length * 10)
    : 50000)
  return (
    <Card className={cn("tabular-nums", className)}>
      {(title || subtitle || action) && (
        <CardHeader>
          <div>
            {title && <CardTitle>{title}</CardTitle>}
            {subtitle && <div className="mt-1 text-xs text-[var(--muted)]">{subtitle}</div>}
          </div>
          {action}
        </CardHeader>
      )}
      <div className="flex gap-[3px]">
        {days.map(d => {
          const expense = formatBlockMoney(d.expenseCents, { hidden })
          const income = formatBlockMoney(d.incomeCents ?? 0, { hidden })
          const label = `${d.date} · 支出 ${expense} · 收入 ${income} · ${d.count ?? 0} 笔`
          const props = {
            "data-day": d.day,
            "aria-label": label,
            className: cn(
              "h-7 min-w-0 flex-1 rounded-[var(--radius-chip)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]",
              onSelectDay && "cursor-pointer transition-[transform,scale,opacity] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.95] hover:opacity-85",
              d.future && "border border-dashed border-[var(--edge-strong)] bg-transparent",
              d.selected && "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--card)]",
            ),
            style: {
              backgroundColor: d.future ? "transparent" : d.expenseCents <= 0 ? "var(--slot)"
                : d.expenseCents >= threshold ? "var(--warn)" : "var(--income)",
            },
          }
          return (
            <Tip key={d.date} label={<span className="tabular-nums">{label}</span>}>
              {onSelectDay
                ? <button type="button" {...props} aria-pressed={Boolean(d.selected)} onClick={() => onSelectDay(d)} />
                : <span role="img" tabIndex={0} {...props} />}
            </Tip>
          )
        })}
      </div>
    </Card>
  )
}
