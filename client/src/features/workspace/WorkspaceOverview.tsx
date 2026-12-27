import { useState } from "react"
import { Link } from "react-router-dom"
import { ChevronRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { todayISO, useApp } from "@/core"
import { deriveSafeToSpendFromBundle, formatSafeToSpendFormula } from "@/features/ledger"
import { formatMoney } from "@/lib/utils"
import type { WidgetsBundle } from "@/types/api"

type HeroMode = "balance" | "expense" | "income" | "today"
const STORAGE_KEY = "sky:overview-hero-mode"
const cell = "min-w-0 text-xs text-[var(--muted)]"
const metric = "mt-1 block text-[15px] sm:text-[16px] font-semibold tabular-nums wrap-anywhere"

function readHeroMode(): HeroMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === "balance" || v === "expense" || v === "income" || v === "today") return v
  } catch {}
  return "balance"
}

function pctChange(curr: number, prev?: number): number | null {
  if (typeof prev !== "number" || prev <= 0) return null
  return ((curr - prev) / prev) * 100
}

export function WorkspaceOverview({ data, current }: { data: WidgetsBundle; current: boolean }) {
  const [savedMode, setSavedMode] = useState<HeroMode>(readHeroMode)
  const [showSafeDetail, setShowSafeDetail] = useState(false)
  const mode: HeroMode = !current && savedMode === "today" ? "balance" : savedMode
  const hidden = useApp().prefs.hide_amounts
  const safeToSpend = current ? deriveSafeToSpendFromBundle(data) : null
  const safeFormula = safeToSpend ? formatSafeToSpendFormula(safeToSpend, formatMoney, hidden) : ""

  const changeMode = (next: HeroMode) => {
    setSavedMode(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch {}
  }

  const todayRow = (data.month_trend?.length ? data.month_trend : data.sparkline_7d ?? []).at(-1)
  const todayIncome = todayRow?.income_cents ?? 0
  const todayExpense = data.today_expense_cents
  const todayBalance = todayIncome - todayExpense

  const prevBalance = typeof data.prev_month_income_cents === "number" && typeof data.prev_month_expense_cents === "number"
    ? data.prev_month_income_cents - data.prev_month_expense_cents : undefined
  const change = hidden ? null
    : mode === "expense" ? pctChange(data.month_expense_cents, data.prev_month_expense_cents)
    : mode === "income" ? pctChange(data.month_income_cents, data.prev_month_income_cents)
    : mode === "balance" && prevBalance && prevBalance > 0 ? pctChange(data.month_balance_cents, prevBalance)
    : null
  const changeGood = change !== null && (mode === "expense" ? change <= 0 : change >= 0)

  const heroLabel = mode === "today" ? "今日结余"
    : `${current ? "本月" : "月"}${mode === "balance" ? "结余" : mode === "expense" ? "支出" : "收入"}`
  const heroValue = mode === "balance" ? data.month_balance_cents
    : mode === "expense" ? (data.month_expense_cents > 0 ? -data.month_expense_cents : data.month_expense_cents)
    : mode === "income" ? data.month_income_cents : todayBalance
  const heroSigned = mode === "income" ? data.month_income_cents > 0 : mode === "today" && todayBalance > 0
  const heroTone = mode === "income"
    ? (data.month_income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]")
    : mode === "expense"
      ? (data.month_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
      : mode === "today"
        ? (todayBalance > 0 ? "text-[var(--income)]" : todayBalance < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
        : (data.month_balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")

  const hasIncome = data.month_income_cents > 0
  const spentRatio = hasIncome ? Math.min(100, Math.max(0, (data.month_expense_cents / data.month_income_cents) * 100)) : 0
  const savingsPct = hasIncome ? Math.round((data.month_balance_cents / data.month_income_cents) * 1000) / 10 : 0
  const overSpent = hasIncome && data.month_expense_cents > data.month_income_cents

  const items: Record<string, string> = current
    ? { balance: "结余", expense: "支出", income: "收入", today: "今日" }
    : { balance: "结余", expense: "支出", income: "收入" }

  return (
    <section aria-label={current ? "今日概览" : "月度概览"}
      className="sky-hero-card flex w-full flex-col justify-between rounded-[var(--radius-card)] border px-5 py-4 shadow-[var(--shadow-card)] max-md:px-4 max-md:py-3.5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--muted)]">{heroLabel}</span>
          <SegmentedControl
            value={mode}
            onChange={(v) => changeMode(v as HeroMode)}
            items={items}
            className="p-0.5 [&>button]:min-h-6 [&>button]:px-2 [&>button]:text-[11.5px]"
          />
        </div>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <MoneyText big value={heroValue} signed={heroSigned}
            className={`text-[clamp(32px,3.8vw,44px)] leading-[1.1] tracking-[-0.025em] wrap-anywhere ${heroTone}`} />
          {change !== null && (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
              changeGood ? "bg-[var(--income-soft)] text-[var(--income)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"
            }`}>
              较上月 {change > 0 ? "+" : ""}{change.toFixed(1)}%
            </span>
          )}
        </div>
        {!hidden && hasIncome && (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-[var(--slot)]">
              <div className={`h-full rounded-full transition-all duration-300 ${overSpent ? "bg-[var(--danger)]" : "bg-[var(--accent)]"}`}
                style={{ width: `${Math.max(spentRatio, data.month_expense_cents > 0 ? 2 : 0)}%` }} />
            </div>
            <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--muted)]">
              {overSpent ? "入不敷出" : `储蓄率 ${savingsPct.toFixed(1)}%`}
            </span>
          </div>
        )}
        {safeToSpend && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <button
              type="button"
              aria-expanded={showSafeDetail}
              title={safeFormula}
              onClick={() => setShowSafeDetail((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--edge)] bg-[var(--slot)]/60 px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <span>可支配</span>
              <MoneyText
                value={safeToSpend.safeCents}
                className={`text-[11.5px] font-semibold tabular-nums ${safeToSpend.safeCents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
              />
            </button>
            {showSafeDetail && (
              <span className="text-[11px] tabular-nums text-[var(--muted)]">{safeFormula}</span>
            )}
          </div>
        )}
      </div>
      <div className={`mt-4 border-t border-[var(--edge)]/70 pt-3.5 grid gap-x-3 gap-y-3 sm:gap-x-4 ${current ? "grid-cols-3" : "grid-cols-2"}`}>
        {mode !== "income" && (
          <div className={cell}>
            收入
            <MoneyText value={data.month_income_cents} signed={data.month_income_cents > 0}
              className={`${metric} ${data.month_income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`} />
          </div>
        )}
        {mode !== "expense" && (
          <div className={cell}>
            支出
            <MoneyText value={data.month_expense_cents > 0 ? -data.month_expense_cents : data.month_expense_cents}
              className={`${metric} ${data.month_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          </div>
        )}
        {mode !== "balance" && (
          <div className={cell}>
            结余
            <MoneyText value={data.month_balance_cents}
              className={`${metric} ${data.month_balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          </div>
        )}
        {current && mode !== "today" && <TodayLink data={data} />}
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
