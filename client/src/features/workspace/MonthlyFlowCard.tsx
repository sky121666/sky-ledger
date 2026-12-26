import { useState } from "react"
import { MoneyText, SmoothAreaChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { TrendPoint, WidgetsBundle } from "@/types/api"

function shortDate(row?: TrendPoint | null) {
  const raw = row?.date || row?.label || ""
  return raw.length >= 10 ? raw.slice(5) : raw
}

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const [range, setRange] = useState<[number, number] | null>(null)
  const [metric, setMetric] = useState<"expense" | "income">("expense")
  const rows = data.month_trend?.length ? data.month_trend : (data.sparkline_7d ?? [])
  const validRange = range && rows[range[0]] && rows[range[1]] ? range : null
  const slice = validRange ? rows.slice(validRange[0], validRange[1] + 1) : rows
  const sum = (list: TrendPoint[], field: "income_cents" | "expense_cents") =>
    list.reduce((total, row) => total + row[field], 0)
  const avgExpense = rows.length ? Math.round(sum(rows, "expense_cents") / rows.length) : null
  const avgIncome = rows.length ? Math.round(sum(rows, "income_cents") / rows.length) : null
  const hasIncome = (avgIncome ?? 0) > 0
  const active = hasIncome ? metric : "expense"
  const expValue = validRange ? sum(slice, "expense_cents") : hovered ? hovered.expense_cents : avgExpense
  const incValue = validRange ? sum(slice, "income_cents") : hovered ? hovered.income_cents : avgIncome
  const scopeLabel = validRange
    ? `${shortDate(rows[validRange[0]])} ~ ${shortDate(rows[validRange[1]])}`
    : hovered ? shortDate(hovered) : "本月日均"

  const primaryValue = active === "income" ? incValue : (expValue != null && expValue > 0 ? -expValue : expValue)
  const primaryTone = active === "income"
    ? ((incValue ?? 0) > 0 ? "text-[var(--income)]" : "text-[var(--ink)]")
    : ((expValue ?? 0) > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] pb-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <MoneyText value={primaryValue} signed={active === "income"} className={`text-2xl leading-7 wrap-anywhere ${primaryTone}`} />
          <span className="text-xs text-[var(--muted)] tabular-nums">{scopeLabel}</span>
          {hasIncome && (
            <span className="inline-flex items-baseline gap-1 text-xs text-[var(--muted)]">
              <span>{active === "income" ? "支出" : "收入"}</span>
              <MoneyText
                value={active === "income" ? (expValue != null && expValue > 0 ? -expValue : expValue) : incValue}
                signed={active !== "income"}
                className={`text-xs font-medium ${active === "income" ? ((expValue ?? 0) > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]") : ((incValue ?? 0) > 0 ? "text-[var(--income)]" : "text-[var(--ink)]")}`}
              />
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {validRange && (
            <button type="button" onClick={() => setRange(null)}
              className="h-7 rounded-[var(--radius-chip)] bg-[var(--slot)] px-2 text-[11.5px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--ink)]">
              重置
            </button>
          )}
          {hasIncome && (
            <SegmentedControl
              value={active}
              onChange={setMetric}
              items={{ expense: "支出", income: "收入" }}
              className="p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"
            />
          )}
        </div>
      </div>
      <SmoothAreaChart rows={rows} field={active === "income" ? "income_cents" : "expense_cents"} height={184}
        color={active === "income" ? "var(--income)" : "var(--danger)"} hideTooltip
        selectedRange={validRange} onSelectRange={setRange}
        emptyText={active === "income" ? "本月暂无收入记录" : "本月暂无支出记录"} onHoverPoint={setHovered} />
    </div>
  )
}
