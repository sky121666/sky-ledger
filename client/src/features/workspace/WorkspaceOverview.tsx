import { Link } from "react-router-dom"
import { ChevronRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { todayISO, useApp } from "@/core"
import type { WidgetsBundle } from "@/types/api"

const cell = "min-w-0 text-xs text-[var(--muted)]"
const metric = "mt-1 block text-[15px] sm:text-[16px] font-semibold tabular-nums wrap-anywhere"

export function WorkspaceOverview({ data, current }: { data: WidgetsBundle; current: boolean }) {
  const hidden = useApp().prefs.hide_amounts
  const previous = data.prev_month_expense_cents
  const change = !hidden && typeof previous === "number" && previous > 0
    ? (data.month_expense_cents - previous) / previous * 100 : null
  const hasIncome = data.month_income_cents > 0
  const spentRatio = hasIncome
    ? Math.min(100, Math.max(0, (data.month_expense_cents / data.month_income_cents) * 100))
    : 0
  const savingsPct = hasIncome
    ? Math.round((data.month_balance_cents / data.month_income_cents) * 1000) / 10
    : 0
  const overSpent = hasIncome && data.month_expense_cents > data.month_income_cents

  return (
    <section aria-label={current ? "今日概览" : "月度概览"}
      className="sky-hero-card flex w-full flex-col justify-between rounded-[var(--radius-card)] border px-5 py-4 shadow-[var(--shadow-card)] max-md:px-4 max-md:py-3.5">
      <div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[var(--muted)]">{current ? "本月支出" : "月支出"}</span>
          {change !== null && (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
              change > 0
                ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                : "bg-[var(--income-soft)] text-[var(--income)]"
            }`}>
              较上月 {change > 0 ? "+" : ""}{change.toFixed(1)}%
            </span>
          )}
        </div>
        <MoneyText big
          value={data.month_expense_cents > 0 ? -data.month_expense_cents : data.month_expense_cents}
          className={`mt-1.5 text-[clamp(32px,3.8vw,44px)] leading-[1.1] tracking-[-0.025em] wrap-anywhere ${
            data.month_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"
          }`} />
        {!hidden && hasIncome && (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-[var(--slot)]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  overSpent ? "bg-[var(--danger)]" : "bg-[var(--accent)]"
                }`}
                style={{ width: `${Math.max(spentRatio, data.month_expense_cents > 0 ? 2 : 0)}%` }}
              />
            </div>
            <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--muted)]">
              {overSpent ? "入不敷出" : `储蓄率 ${savingsPct.toFixed(1)}%`}
            </span>
          </div>
        )}
      </div>
      <div className={`mt-4 border-t border-[var(--edge)]/70 pt-3.5 grid gap-x-3 gap-y-3 sm:gap-x-4 ${current ? "grid-cols-3" : "grid-cols-2"}`}>
        <div className={cell}>
          收入
          <MoneyText
            value={data.month_income_cents}
            signed={data.month_income_cents > 0}
            className={`${metric} ${data.month_income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`}
          />
        </div>
        <div className={cell}>
          结余
          <MoneyText
            value={data.month_balance_cents}
            className={`${metric} ${data.month_balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
          />
        </div>
        {current && <TodayLink data={data} />}
      </div>
    </section>
  )
}

function TodayLink({ data }: { data: WidgetsBundle }) {
  const today = todayISO()
  return (
    <Link to={`/ledger?start=${today}&end=${today}`} aria-label="今天花费"
      className={`${cell} no-underline -m-1.5 rounded-[var(--radius-slot)] p-1.5 transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] hover:bg-[var(--slot)] active:bg-[var(--slot-hover)] motion-safe:active:scale-[0.99]`}>
      <span className="flex items-center gap-0.5">今日 <ChevronRight size={13} strokeWidth={1.75} className="opacity-65" /></span>
      <MoneyText
        value={data.today_expense_cents > 0 ? -data.today_expense_cents : data.today_expense_cents}
        className={`${metric} ${data.today_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
    </Link>
  )
}
