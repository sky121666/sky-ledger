import { useQuery } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import type { AnalyticsOverview, CategoryRank, CategoryTrendResponse, ListResponse, NetWorthHistoryResponse, TagBreakdown, TrendPoint } from "@/types/api"

export type AnalyticsPeriod = "month" | "year" | "custom"
export type AnalyticsOverviewResponse = Omit<AnalyticsOverview, "period"> & { period: AnalyticsPeriod }
export type AnalyticsFlowType = "expense" | "income"

export function monthEnd(month: string) {
  const date = new Date(month + "-01")
  date.setUTCMonth(date.getUTCMonth() + 1, 0)
  return date.toISOString().slice(0, 10)
}

export function ledgerPeriod(period: AnalyticsPeriod, month: string, start?: string, end?: string): Record<string, string> {
  if (period === "month") return { month }
  const year = month.slice(0, 4)
  if (period === "year") return { start: year + "-01-01", end: year + "-12-31" }
  return { start: start || month + "-01", end: end || monthEnd(month) }
}

export function buildAnalyticsQuery(period: AnalyticsPeriod, monthValue: string, start?: string, end?: string): string {
  if (period === "custom") {
    const range = ledgerPeriod(period, monthValue, start, end)
    return `?period=custom&start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}`
  }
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

export function useAnalyticsOverview(period: AnalyticsPeriod, monthValue: string, start?: string, end?: string) {
  const path = `analytics/overview${buildAnalyticsQuery(period, monthValue, start, end)}`
  return useQuery<AnalyticsOverviewResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<AnalyticsOverviewResponse>,
    placeholderData: (prev) => prev,
  })
}

export function useAnalyticsTrend(period: AnalyticsPeriod, monthValue: string, start?: string, end?: string) {
  const path = `analytics/trend${buildAnalyticsQuery(period, monthValue, start, end)}`
  return useQuery<ListResponse<TrendPoint>>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<ListResponse<TrendPoint>>,
    placeholderData: (prev) => prev,
  })
}

export function useAnalyticsCategoriesQuery(
  period: AnalyticsPeriod,
  monthValue: string,
  type: AnalyticsFlowType,
  start?: string, end?: string,
) {
  const path = `analytics/categories${buildAnalyticsQuery(period, monthValue, start, end)}&type=${type}`
  return useQuery<{ total_cents: number; items: CategoryRank[] }>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<{ total_cents: number; items: CategoryRank[] }>,
  })
}

export function useAnalyticsCategories(
  period: AnalyticsPeriod, monthValue: string, type: AnalyticsFlowType, start?: string, end?: string,
) {
  const query = useAnalyticsCategoriesQuery(period, monthValue, type, start, end)
  return query.data ?? { total_cents: 0, items: [] }
}

export function useAnalyticsNetWorthHistory(period: AnalyticsPeriod, monthValue: string, start?: string, end?: string) {
  const path = `analytics/net-worth-history${buildAnalyticsQuery(period, monthValue, start, end)}`
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<NetWorthHistoryResponse>,
  })
}

export function useAnalyticsTags(period: AnalyticsPeriod, monthValue: string, type: AnalyticsFlowType, start?: string, end?: string) {
  const path = `analytics/tags${buildAnalyticsQuery(period, monthValue, start, end)}&type=${type}`
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<TagBreakdown>,
  })
}

export function useCategoryTrend(
  categoryId: number | null, type: AnalyticsFlowType, months: 6 | 12, endMonth: string, enabled: boolean,
) {
  const path = `analytics/category-trend?category_id=${categoryId ?? 0}&type=${type}&months=${months}&end_month=${encodeURIComponent(endMonth)}`
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<CategoryTrendResponse>,
    enabled,
  })
}
