import { useQuery } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import type { TransactionsResponse } from "@/types/api"

export interface LedgerFilters {
  month: string
  q: string
  type: string
  account_id: string
  category_id: string
  tag: string
  start: string
  end: string
  min_amount_cents: string
  max_amount_cents: string
}

export function filtersFromParams(sp: URLSearchParams, fallbackMonth: string): LedgerFilters {
  const start = sp.get("start") || ""
  const end = sp.get("end") || ""
  const all = sp.get("all") === "1"
  return {
    month: sp.get("month") || (start || end || all ? "" : fallbackMonth),
    q: sp.get("q") || "",
    type: sp.get("type") || "",
    account_id: sp.get("account_id") || "",
    category_id: sp.get("category_id") || "",
    tag: sp.get("tag") || "",
    start,
    end,
    min_amount_cents: sp.get("min_amount_cents") || "",
    max_amount_cents: sp.get("max_amount_cents") || "",
  }
}

export function buildLedgerQuery(filters: LedgerFilters, page: number, pageSize = 30): string {
  const qs = new URLSearchParams()
  Object.entries(filters).forEach(([k, v]) => {
    if (v) qs.set(k, v)
  })
  qs.set("page", String(page))
  qs.set("page_size", String(pageSize))
  return qs.toString()
}

export function hasActiveFilters(filters: LedgerFilters, defaultMonth: string): boolean {
  return Boolean(
    filters.q ||
      filters.type ||
      filters.account_id ||
      filters.category_id ||
      filters.tag ||
      filters.start ||
      filters.end ||
      filters.min_amount_cents ||
      filters.max_amount_cents ||
      filters.month !== defaultMonth,
  )
}

export function useTransactionsQuery(filters: LedgerFilters, page: number, pageSize = 30) {
  const path = `transactions?${buildLedgerQuery(filters, page, pageSize)}`
  return useQuery<TransactionsResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<TransactionsResponse>,
    placeholderData: (prev) => prev,
  })
}
