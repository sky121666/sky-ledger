import type { OutboxPayload, RecurringItem } from "@/types/api"

export type QuickMode = "transactions" | "templates" | "recurring"

export interface SaveTransactionPayload extends Omit<OutboxPayload, "tags" | "remark"> {
  tags: string[]
  remark: string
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
