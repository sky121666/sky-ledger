import { useApiData, useApiList, useApiQuery } from "@/core"
import type { AnalyticsOverview, CategoryRank, TrendPoint } from "@/types/api"

export type AnalyticsPeriod = "month" | "year"
export type AnalyticsFlowType = "expense" | "income"

export function buildAnalyticsQuery(period: AnalyticsPeriod, monthValue: string): string {
  const val = period === "year" ? monthValue.slice(0, 4) : monthValue
  return `?period=${period}&value=${encodeURIComponent(val)}`
}

export function getYearOptions(selectedYear: string): Array<{ value: string; label: string }> {
  const current = new Date().getFullYear()
  const years = new Set<number>()
  for (let i = 0; i < 30; i += 1) {
    years.add(current + 1 - i)
  }
  const parsed = Number(selectedYear)
  if (Number.isInteger(parsed) && parsed > 1900 && parsed < 2200) {
    years.add(parsed)
  }
  return Array.from(years)
    .sort((a, b) => b - a)
    .map((y) => ({ value: String(y), label: `${y} 年` }))
}

export function useAnalyticsOverview(period: AnalyticsPeriod, monthValue: string) {
  return useApiQuery<AnalyticsOverview>(`analytics/overview${buildAnalyticsQuery(period, monthValue)}`)
}

export function useAnalyticsTrend(period: AnalyticsPeriod, monthValue: string): TrendPoint[] {
  return useApiList<TrendPoint>(`analytics/trend${buildAnalyticsQuery(period, monthValue)}`)
}

export function useAnalyticsCategories(
  period: AnalyticsPeriod,
  monthValue: string,
  type: AnalyticsFlowType,
): { total_cents: number; items: CategoryRank[] } {
  const data = useApiData<{ total_cents: number; items: CategoryRank[] }>(
    `analytics/categories${buildAnalyticsQuery(period, monthValue)}&type=${type}`,
  )
  return data ?? { total_cents: 0, items: [] }
}
