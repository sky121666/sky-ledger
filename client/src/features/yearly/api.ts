import { useQuery } from "@tanstack/react-query"
import { request } from "@/platform/bridge"
import type { CategoryRank } from "@/types/api"

type Flow = {
  income_cents: number
  expense_cents: number
  balance_cents: number
  tx_count: number
  refund_count: number
}

export type YearTotals = Flow & { year: string }
export type YearMonth = Flow & { label: string }
export type Breakdown = { total_cents: number; items: Required<CategoryRank>[] }

export type YearReport = {
  current: YearTotals
  previous: YearTotals
  months: YearMonth[]
  income_categories: Breakdown
  expense_categories: Breakdown
}

export function useYearReport(year: string) {
  const path = `analytics/yearly?year=${year}`
  return useQuery({
    queryKey: [path],
    // Always use one server snapshot. Never export another year's placeholder
    // or combine cached categories with locally pending transaction totals.
    queryFn: async () => {
      const report: YearReport = await (await request(path)).json()
      if (report.current.year !== year || report.months.length !== 12) throw Error("年度报告不完整，请重试")
      const flows = [report.current, report.previous, ...report.months]
      const categories = [...report.income_categories.items, ...report.expense_categories.items]
      if (flows.some((r) => ![r.income_cents, r.expense_cents, r.balance_cents].every(Number.isSafeInteger))
        || categories.some((r) => !Number.isSafeInteger(r.amount_cents))) {
        throw Error("金额超出可精确显示的范围")
      }
      return report
    },
    staleTime: 0,
    gcTime: 0,
  })
}
