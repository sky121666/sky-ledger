import { useState } from "react"
import { MoneyText, SmoothAreaChart } from "@/components/bento"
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
  const prefix = validRange
    ? `${shortDate(rows[validRange[0]])} ~ ${shortDate(rows[validRange[1]])} `
    : hovered ? `${shortDate(hovered)} 当日` : "本月日均"

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-end justify-between gap-3 border-b border-[var(--edge)] text-xs text-[var(--muted)]">
        <button type="button" aria-pressed={active === "expense"} onClick={() => setMetric("expense")}
          className={`min-w-0 cursor-pointer border-b-2 pb-3 text-left transition-opacity ${active === "expense" ? "border-[var(--danger)] opacity-100" : "border-transparent opacity-60 hover:opacity-90"}`}>
          <span>{prefix}支出</span>
          <MoneyText value={expValue != null && expValue > 0 ? -expValue : expValue}
            className={`mt-1 block leading-7 wrap-anywhere transition-all ${active === "expense" ? "text-2xl" : "text-base"} ${expValue != null && expValue > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
        </button>
        <div className="flex items-end gap-3">
          {validRange && (
            <button type="button" onClick={() => setRange(null)}
              className="mb-3 rounded-[var(--radius-chip)] bg-[var(--slot)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--ink)]">
              重置
            </button>
          )}
          {hasIncome && (
            <button type="button" aria-pressed={active === "income"} onClick={() => setMetric("income")}
              className={`min-w-0 cursor-pointer border-b-2 pb-3 text-right transition-opacity ${active === "income" ? "border-[var(--income)] opacity-100" : "border-transparent opacity-60 hover:opacity-90"}`}>
              <span>{prefix}收入</span>
              <MoneyText value={incValue} signed
                className={`mt-1 block leading-7 wrap-anywhere transition-all ${active === "income" ? "text-2xl" : "text-base"} ${(incValue ?? 0) > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`} />
            </button>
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
