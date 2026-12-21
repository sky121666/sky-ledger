import type { TrendPoint } from "@/types/api"
import type { AnalyticsPeriod } from "./api"

export function calendarGrid(period: AnalyticsPeriod, monthValue: string, rows: TrendPoint[]) {
  const yearly = period === "year"
  const [year, month] = monthValue.split("-").map(Number)
  const prefix = yearly ? monthValue.slice(0, 4) : monthValue
  const offset = yearly ? 0 : (new Date(year, month - 1, 1).getDay() + 6) % 7
  const length = yearly ? 12 : new Date(year, month, 0).getDate()
  const byLabel = new Map(rows.map((row) => [row.label || row.date, row]))
  const cells = Array.from({ length }, (_, i) => {
    const label = `${prefix}-${String(i + 1).padStart(2, "0")}`
    const row = byLabel.get(label)
    const income = row?.income_cents ?? 0
    const expense = row?.expense_cents ?? 0
    return {
      label, income, expense,
      balance: row?.balance_cents ?? income - expense,
      count: row?.tx_count ?? (row ? undefined : 0),
    }
  })
  return { cells, offset, peak: Math.max(1, ...cells.map((cell) => cell.expense)) }
}

const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 })

export function compactAmount(cents: number) {
  if (cents === 0) return "—"
  if (Math.abs(cents) < 10000) return String(cents / 100)
  return compact.format(cents / 100)
}
