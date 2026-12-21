import type { RecurringItem, TxType } from "@/types/api"

export type QuickMode = "transactions" | "templates" | "recurring"

export interface SaveTransactionPayload {
  type: TxType
  amount_cents: number
  account_id: number
  to_account_id?: number | null
  category_id?: number | null
  tags: string[]
  occurred_on: string
  remark: string
  client_key?: string
  external_source?: string
  external_ref?: string
  force_duplicate?: boolean
  base_updated_at?: string
  name?: string
  frequency?: RecurringItem["frequency"]
}

export type { OutboxItem } from "@/types/api"
