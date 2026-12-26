import { area, curveMonotoneX, line } from "d3-shape"
import { useId, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeftRight, ChevronRight } from "lucide-react"
import { MoneyText, useBoxWidth } from "@/components/bento"
import { todayISO, useApp } from "@/core"
import type { WidgetsBundle } from "@/types/api"

const cell = "min-w-0 text-xs text-[var(--muted)]"
const metric = "mt-1 block text-[15px] sm:text-[16px] font-semibold tabular-nums wrap-anywhere"

export function WorkspaceOverview({ data, current }: { data: WidgetsBundle; current: boolean }) {
  const [heroMode, setHeroMode] = useState<"balance" | "expense">("balance")
  const hidden = useApp().prefs.hide_amounts
  const previous = data.prev_month_expense_cents
  const change = !hidden && typeof previous === "number" && previous > 0
    ? (data.month_expense_cents - previous) / previous * 100 : null
  const comparison = change !== null && (
    <span className="text-[11px] text-[var(--muted)] tabular-nums">较上月 {change > 0 ? "+" : ""}{change.toFixed(1)}%</span>
  )
  const sparkRows = data.sparkline_7d ?? []
  const showSpark = !hidden && sparkRows.length >= 2
  const sparkValues = useMemo(() => {
    if (heroMode === "expense") return sparkRows.map((p) => Number(p.expense_cents ?? 0))
    const out = new Array<number>(sparkRows.length)
    let running = data.month_balance_cents
    for (let i = sparkRows.length - 1; i >= 0; i--) {
      out[i] = running
      running -= Number(sparkRows[i].income_cents ?? 0) - Number(sparkRows[i].expense_cents ?? 0)
    }
    return out
  }, [heroMode, sparkRows, data.month_balance_cents])

  return (
    <section aria-label={current ? "今日概览" : "月度概览"}
      className="sky-hero-card flex w-full flex-col justify-between rounded-[var(--radius-card)] border px-5 py-4 shadow-[var(--shadow-card)] max-md:px-4 max-md:py-3.5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <button type="button" aria-pressed={heroMode === "expense"}
              onClick={() => setHeroMode(heroMode === "balance" ? "expense" : "balance")}
              className="-m-1.5 flex items-center gap-1.5 rounded-[var(--radius-slot)] p-1.5 text-xs font-medium text-[var(--muted)] transition-colors duration-150 hover:bg-[var(--slot)] hover:text-[var(--ink)] active:bg-[var(--slot-hover)]">
              {current ? "本月" : "月"}{heroMode === "balance" ? "结余" : "支出"}
              <ArrowLeftRight aria-hidden size={12} strokeWidth={1.75} className="opacity-55" />
            </button>
            {heroMode === "expense" && comparison}
          </div>
          <span className="text-xs text-[var(--muted)] tabular-nums">{data.tx_count ?? 0} 笔</span>
        </div>
        <MoneyText big
          value={heroMode === "balance" ? data.month_balance_cents : data.month_expense_cents > 0 ? -data.month_expense_cents : data.month_expense_cents}
          className={`mt-1.5 text-[clamp(32px,3.8vw,44px)] leading-[1.1] tracking-[-0.025em] wrap-anywhere ${
            heroMode === "expense"
              ? (data.month_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
              : (data.month_balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
          }`} />
        {showSpark && <HeroSparkline values={sparkValues} />}
      </div>
      <div className={`${showSpark ? "mt-2.5" : "mt-4"} border-t border-[var(--edge)]/70 pt-3.5 grid gap-x-3 gap-y-3 sm:gap-x-4 ${current ? "grid-cols-3" : "grid-cols-2"}`}>
        <div className={cell}>
          收入
          <MoneyText
            value={data.month_income_cents}
            signed={data.month_income_cents > 0}
            className={`${metric} ${data.month_income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`}
          />
        </div>
        <div className={cell}>
          {heroMode === "balance" ? "支出" : "结余"}
          <MoneyText
            value={heroMode === "balance" ? (data.month_expense_cents > 0 ? -data.month_expense_cents : data.month_expense_cents) : data.month_balance_cents}
            className={`${metric} ${
              heroMode === "balance"
                ? (data.month_expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
                : (data.month_balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
            }`} />
        </div>
        {current && <TodayLink data={data} />}
      </div>
    </section>
  )
}

function HeroSparkline({ values }: { values: number[] }) {
  const gid = useId()
  const [boxRef, width] = useBoxWidth()
  const height = 68
  const layout = useMemo(() => {
    const min = Math.min(...values)
    const max = Math.max(...values)
    const span = max - min
    const pad = span > 0 ? span * 0.15 : 1
    const low = min - pad
    const high = max + pad
    const right = Math.max(12, width - 10)
    const base = Math.max(12, height - 3)
    const top = 8
    const bottom = Math.max(top + 2, height - 6)
    const x = (i: number) => 2 + (right - 2) * i / Math.max(1, values.length - 1)
    const y = (v: number) => top + (bottom - top) * (high - v) / (high - low)
    const pos = (_: number, i: number) => x(i)
    const last = Math.max(0, values.length - 1)
    return {
      fill: area<number>().curve(curveMonotoneX).x(pos).y0(base).y1(y)(values) ?? "",
      stroke: line<number>().curve(curveMonotoneX).x(pos).y(y)(values) ?? "",
      endX: x(last),
      endY: y(values[last] ?? 0),
      base,
      right,
    }
  }, [values, width])
  return (
    <div ref={boxRef} className="mt-2 w-full" style={{ height }} aria-hidden="true">
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--muted)" stopOpacity={0.12} />
            <stop offset="100%" stopColor="var(--muted)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <line x1={2} x2={layout.right} y1={layout.base} y2={layout.base} stroke="var(--edge)" strokeDasharray="3 4" />
        <path d={layout.fill} fill={`url(#${gid})`} />
        <path d={layout.stroke} fill="none" stroke="var(--muted)" strokeWidth={1.75} strokeLinecap="round" />
        <circle cx={layout.endX} cy={layout.endY} r={2.75} fill="var(--muted)" stroke="var(--card)" strokeWidth={1.5} />
      </svg>
    </div>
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
