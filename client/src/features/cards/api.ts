import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/platform/bridge"

export interface CardSettings {
  version: number
  statement_day: number
  due_day: number
  minimum_bps: number
  minimum_floor_cents: number
  opening_cents: number
  manual_minimum_cents: number | null
}

export const itemKinds = {
  expense: "消费", transfer_out: "转出", payment: "转入还款", refund: "退款 / 报销",
  income: "入账", adjustment: "余额调整", installment: "分期变动", lending: "借贷变动",
}

export interface CardItem {
  transaction_id: number | null
  refund_of_id: number | null
  kind: keyof typeof itemKinds
  occurred_on: string
  remark: string
  delta_cents: number
  applied_cents: number
}

export interface Statement {
  account_id: number
  settings: CardSettings
  as_of: string
  statement_start: string
  statement_on: string
  next_statement_on: string
  due_on: string
  days_until_due: number
  carry_cents: number
  billed_cents: number
  paid_cents: number
  offset_cents: number
  remaining_cents: number
  unbilled_cents: number
  debt_cents: number
  available_cents: number
  minimum_cents: number
  minimum_remaining_cents: number
  items: CardItem[]
}

// Existing transfer, refund, adjustment, installment and sync writes invalidate
// the accounts prefix. Never reuse another card's data while switching.
const key = (id: number) => ["accounts", "liabilities/cards", id]
const path = (id: number) => "liabilities/cards/" + id

export function useStatement(id: number, asOf: string) {
  return useQuery<Statement>({
    queryKey: [...key(id), asOf],
    queryFn: () => api(path(id) + (asOf ? "?as_of=" + asOf : "")),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
}

export function useSaveSettings(id: number) {
  const client = useQueryClient()
  return async (settings: CardSettings) => {
    const statement: Statement = await api(path(id), "PUT", settings)
    await client.cancelQueries({ queryKey: key(id) })
    client.setQueryData([...key(id), ""], statement)
    await client.invalidateQueries({ queryKey: key(id), type: "inactive", refetchType: "none" })
  }
}

export function previousDay(date: string) {
  const instant = new Date(date + "T00:00:00Z")
  instant.setUTCDate(instant.getUTCDate() - 1)
  return instant.toISOString().slice(0, 10)
}
