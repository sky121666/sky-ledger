import { Link } from "react-router-dom"
import { Plus, Target } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { useApp } from "@/core"
import type { WidgetsBundle } from "@/types/api"
import { getWidgetHref } from "./api"

export function SavingsGoalsCard({ data }: { data: WidgetsBundle }) {
  const hidden = useApp().prefs.hide_amounts
  const goals = data.goals_preview
  const href = getWidgetHref("savings_goals", data.month)
  if (!goals?.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2.5 py-5 text-center">
        <span aria-hidden className="flex size-9 items-center justify-center rounded-[11px] bg-[var(--slot)] text-[var(--muted)]">
          <Target size={17} strokeWidth={1.75} />
        </span>
        <span className="text-xs text-[var(--muted)]">设定阶段目标，追踪攒钱进度</span>
        <Link
          to={href}
          className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-chip)] border border-[var(--edge-strong)] bg-[var(--card)] px-3.5 text-[12.5px] font-medium text-[var(--ink)] no-underline transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent-ink)]"
        >
          <Plus size={14} strokeWidth={2} />
          添加储蓄目标
        </Link>
      </div>
    )
  }
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 sm:grid-cols-2">
      {goals.map(goal => {
        const progress = goal.target_cents > 0 ? Math.max(0, Math.min(100, goal.saved_cents / goal.target_cents * 100)) : 0
        const pct = Math.round(progress)
        return (
          <li key={goal.id} className="flex min-w-0 flex-col gap-2 rounded-[12px] border border-[var(--edge)] bg-[var(--bg)]/55 px-3.5 py-3 text-xs text-[var(--muted)]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                  <Target size={13} strokeWidth={1.85} />
                </span>
                <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{goal.name}</span>
              </span>
              {!hidden && (
                <span className="shrink-0 font-semibold tabular-nums text-[var(--accent-ink)]">
                  {goal.completed ? "已完成" : `${pct}%`}
                </span>
              )}
            </div>
            {!hidden && (
              <div role="progressbar" aria-label={goal.name} aria-valuenow={pct}
                className="h-1.5 overflow-hidden rounded-full bg-[var(--slot)]">
                <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out" style={{ width: `${progress}%` }} />
              </div>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11.5px] tabular-nums">
              <span className="wrap-anywhere">
                已存 <MoneyText value={goal.saved_cents} className="font-semibold text-[var(--ink)]" /> / <MoneyText value={goal.target_cents} />
              </span>
              {!goal.completed && goal.due_on && <time dateTime={goal.due_on}>截止 {goal.due_on}</time>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
