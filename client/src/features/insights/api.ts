import { useQuery } from "@tanstack/react-query"
import { api } from "@/platform/bridge"

type Totals = {
  income_cents: number
  expense_cents: number
  balance_cents: number
  tx_count: number
  refund_count: number
}
type Dates = { start_on: string; end_on: string }
type Intent = Dates & { metric: "income" | "expense" | "balance"; keyword: string }
type Parsed = { source: "local" | "ai"; intent: Intent; message?: string }
export type Detail = {
  id: number
  type: "income" | "expense"
  amount_cents: number
  occurred_on: string
  remark: string
  account_name: string
  refund_of_id: number | null
}
type Answer = Totals & { match: "all" | "category" | "keyword"; amount_cents: number; items: Detail[] }

export type InsightAlert = {
  kind: "duplicate" | "price_rise" | "large"
  transaction: Detail
  reference_cents: number
  reference_id: number
}
type Change = {
  category_id: number | null
  name: string
  expense_cents: number
  previous_cents: number
  change_cents: number
  limit_cents: number
}
export type Monthly = {
  current: Dates & Totals
  previous: Dates & Totals
  last_year: Dates & Totals
  limit_cents: number
  fixed_cents: number
  fixed_count: number
  categories: Change[]
  alerts: InsightAlert[]
  alert_count: number
  sample_count: number
}

export function useInsights<T>(path: string) {
  return useQuery<T>({ queryKey: [path], queryFn: () => api(path), staleTime: 0 })
}

export async function askLedger({ question, use_ai }: { question: string; use_ai: boolean }) {
  const parsed: Parsed = await api("ai/insight-intent", "POST", { question, use_ai })
  const answer: Answer = await api("analytics/insights/query", "POST", parsed.intent)
  return { ...parsed, answer }
}
