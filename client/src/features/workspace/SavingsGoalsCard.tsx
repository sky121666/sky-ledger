import { Link } from "react-router-dom"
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
      <Link to={href} className="rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 text-center text-sm text-[var(--ink-secondary)] hover:bg-[var(--slot-hover)]">
        添加储蓄目标
      </Link>
    )
  }
  return (
    <ul className="m-0 grid list-none gap-3 p-0">
      {goals.map(goal => {
        const progress = goal.target_cents > 0 ? Math.max(0, Math.min(100, goal.saved_cents / goal.target_cents * 100)) : 0
        return (
          <li key={goal.id} className="grid min-w-0 gap-1.5 text-xs text-[var(--muted)]">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="truncate text-sm font-medium text-[var(--ink)]">{goal.name}</span>
              {goal.completed ? <span>已完成</span> : goal.due_on && <time dateTime={goal.due_on}>截止 {goal.due_on}</time>}
            </div>
            {!hidden && (
              <div role="progressbar" aria-label={goal.name} aria-valuenow={Math.round(progress)}
                className="h-1.5 overflow-hidden rounded-full bg-[var(--slot)]">
                <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${progress}%` }} />
              </div>
            )}
            <div className="wrap-anywhere">已存 <MoneyText value={goal.saved_cents} /> / <MoneyText value={goal.target_cents} /></div>
          </li>
        )
      })}
    </ul>
  )
}
