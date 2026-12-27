export type CategoryType = "expense" | "income"
export type TxType = "expense" | "income" | "transfer"

export interface Category {
  id: number
  name: string
  type: CategoryType
  icon: string
  color?: string
  sort_order: number
  is_default: boolean
}

export interface Tag {
  id: number
  name: string
  color?: string
}

export interface Transaction {
  id: number
  type: TxType
  amount_cents: number
  account_id: number
  account_name: string
  to_account_id: number | null
  to_account_name: string
  category_id: number | null
  category_name: string
  category_icon: string
  category_color?: string
  tags: string[]
  occurred_on: string
  remark: string
  client_key?: string
  external_source?: string
  external_ref?: string
  exclude_from_stats?: boolean
  refund_of_id?: number | null
  refunded_cents?: number
  file_count?: number
  suspect_of_id?: number | null
  _pending?: boolean
  created_at: string
  updated_at: string
}

export interface DuplicateSuspectItem {
  transaction: Transaction
  original: Transaction
  reason: string
}

export interface OutboxPayload {
  type: TxType
  amount_cents: number
  account_id: number
  to_account_id?: number | null
  category_id?: number | null
  use_category_rules?: boolean
  tags?: string[]
  occurred_on: string
  remark?: string
  client_key?: string
  external_source?: string
  external_ref?: string
  exclude_from_stats?: boolean
  refund_of_id?: number | null
  base_updated_at?: string
  force_duplicate?: boolean
}

export interface OutboxItem {
  op_id: string
  rev?: number
  action: "create" | "update" | "delete"
  temp_id?: number
  transaction_id?: number
  client_key?: string
  base_updated_at?: string
  force?: boolean
  payload?: OutboxPayload
  meta?: {
    account_name?: string
    to_account_name?: string
    category_name?: string
    category_icon?: string
    inherited_category_id?: number | null
    prev_tx?: Transaction
  }
  status: "pending" | "conflict" | "error"
  message?: string
  server_transaction?: Transaction
  created_at: string
}

export interface SyncOp {
  op_id: string
  action: "create" | "update" | "delete"
  transaction_id?: number
  client_key?: string
  base_updated_at?: string
  force?: boolean
  payload?: OutboxPayload
}

export interface SyncOpResult {
  op_id: string
  status: "applied" | "duplicate_ignored" | "conflict" | "error"
  message?: string
  transaction?: Transaction
  server_transaction?: Transaction
}

export interface TransactionsResponse {
  items: Transaction[]
  total: number
  income_cents: number
  expense_cents: number
  page: number
  page_size: number
}

export interface TemplateItem {
  id: number
  name: string
  type: TxType
  amount_cents: number
  account_id: number
  to_account_id?: number | null
  category_id?: number | null
  tags?: string[]
  remark?: string
}

export interface RecurringItem extends TemplateItem {
  frequency: "monthly" | "weekly" | "daily"
  anchor_day?: number
  auto_enabled?: boolean
  next_run_on?: string
  last_run_on?: string
}
