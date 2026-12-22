import type { RecurringItem, TxType } from "@/types/api"

export type QuickMode = "transactions" | "templates" | "recurring"

export interface SaveTransactionPayload {
  type: TxType
  amount_cents: number
  account_id: number
  to_account_id?: number | null
  category_id?: number | null
  use_category_rules?: boolean
  tags: string[]
  occurred_on: string
  remark: string
  client_key?: string
  external_source?: string
  external_ref?: string
  exclude_from_stats?: boolean
  refund_of_id?: number | null
  force_duplicate?: boolean
  base_updated_at?: string
  name?: string
  frequency?: RecurringItem["frequency"]
}

export interface BatchUpdateTransactionsPayload {
  ids: number[]
  base_versions: Record<string, string>
  account_id?: number
  category_id?: number
  clear_category?: boolean
  add_tags?: string[]
  remove_tags?: string[]
  exclude_from_stats?: boolean
}

export type { OutboxItem } from "@/types/api"
