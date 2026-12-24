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
  function date(key: string) {
    const value = sp.get(key) ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return ""
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : ""
  }
  function integer(key: string, allowZero = true) {
    const value = sp.get(key) ?? ""
    if (allowZero && value === "0") return value
    return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : ""
  }
  const start = date("start")
  const end = date("end")
  const month = sp.get("month")
  const type = sp.get("type") ?? ""
  const all = sp.get("all") === "1"
  return {
    month: month === null ? (start || end || all ? "" : fallbackMonth)
      : /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : "",
    q: sp.get("q") || "",
    type: ["income", "expense", "transfer"].includes(type) ? type : "",
    account_id: integer("account_id", false),
    category_id: integer("category_id"),
    tag: sp.get("tag") || "",
    start,
    end,
    min_amount_cents: integer("min_amount_cents"),
    max_amount_cents: integer("max_amount_cents"),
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
