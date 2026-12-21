import { useQuery } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import type { AnalyticsOverview, CategoryRank, ListResponse, NetWorthHistoryResponse, TagBreakdown, TrendPoint } from "@/types/api"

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
  const path = `analytics/overview${buildAnalyticsQuery(period, monthValue)}`
  return useQuery<AnalyticsOverview>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<AnalyticsOverview>,
    placeholderData: (prev) => prev,
  })
}

export function useAnalyticsTrend(period: AnalyticsPeriod, monthValue: string) {
  const path = `analytics/trend${buildAnalyticsQuery(period, monthValue)}`
  return useQuery<ListResponse<TrendPoint>>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<ListResponse<TrendPoint>>,
    placeholderData: (prev) => prev,
  })
}

export function useAnalyticsCategories(
  period: AnalyticsPeriod,
  monthValue: string,
  type: AnalyticsFlowType,
): { total_cents: number; items: CategoryRank[] } {
  const path = `analytics/categories${buildAnalyticsQuery(period, monthValue)}&type=${type}`
  const query = useQuery<{ total_cents: number; items: CategoryRank[] }>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<{ total_cents: number; items: CategoryRank[] }>,
    placeholderData: (prev) => prev,
  })
  return query.data ?? { total_cents: 0, items: [] }
}

export function useAnalyticsNetWorthHistory(period: AnalyticsPeriod, monthValue: string) {
  const path = `analytics/net-worth-history${buildAnalyticsQuery(period, monthValue)}`
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<NetWorthHistoryResponse>,
  })
}

export function useAnalyticsTags(period: AnalyticsPeriod, monthValue: string, type: AnalyticsFlowType) {
  const path = `analytics/tags${buildAnalyticsQuery(period, monthValue)}&type=${type}`
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<TagBreakdown>,
  })
}
