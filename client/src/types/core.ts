export type ThemeName = "stone" | "zinc"
export type ColorMode = "light" | "dark" | "system"
export type AccentName = "emerald" | "indigo" | "mono" | `#${string}`
export type BrandMode = "both" | "icon" | "text"
export type NavMode = "top" | "rail"
export type InventoryCardStyle = "ambient" | "thumb" | "cover"
export type WidgetId =
  | "savings_goals" | "monthly_flow" | "budget" | "spending"
  | "recent" | "net_worth" | "accounts" | "inventory_alerts" | "liabilities_due"

export interface Preferences {
  theme: ThemeName
  color_mode: ColorMode
  accent: AccentName
  brand_mode: BrandMode
  brand_title: string
  brand_icon: string
  nav_mode: NavMode
  rail_collapsed: boolean
  hide_amounts: boolean
  bento_widgets: WidgetId[]
  inventory_card_style: InventoryCardStyle
  inventory_bg_opacity: number
  pinned_tools: string[]
  ai_enabled: boolean
  ai_auto_classify: boolean
  ai_auto_create_category: boolean
  ai_auto_create_rules: boolean
}

export interface UserProfile {
  id: number
  username: string
  display_name: string
  created_at: string
}

export interface AuthStatus {
  book?: import("@/platform/bookSession").Book
  initialized: boolean
  authenticated: boolean
  user: UserProfile | null
  db_driver?: "sqlite" | "postgres"
  encryption_enabled?: boolean
}

export interface AuthSession {
  token: string
  user: UserProfile
}

export type AccountType = "cash" | "bank" | "credit" | "wallet" | "investment" | "loan" | "other"

export interface NetWorthSummary {
  total_assets_cents: number
  total_liabilities_cents: number
  net_assets_cents: number
  lending_receivable_cents?: number
  lending_payable_cents?: number
  by_type?: Array<{ type: AccountType; balance_cents: number; is_liability: boolean }>
}

export interface Account {
  id: number
  name: string
  type: AccountType
  icon: string
  initial_balance_cents: number
  balance_cents: number
  credit_limit_cents: number
  note: string
  is_archived: boolean
  sort_order: number
}

export interface AccountsResponse {
  items: Account[]
  net_worth: NetWorthSummary
}

export interface AccountLog {
  id: number
  account_id: number
  account_name: string
  transaction_id: number | null
  type: string
  delta_cents: number
  balance_after_cents: number
  occurred_on: string
  remark: string
  category_name: string
  category_icon: string
  created_at: string
}

export interface AccountLogsResponse {
  items: AccountLog[]
  total: number
  page: number
  page_size: number
}

export type CategoryType = "expense" | "income"
export type TxType = "expense" | "income" | "transfer"

export interface Category {
  id: number
  name: string
  type: CategoryType
  icon: string
  sort_order: number
  is_default: boolean
}

export interface Tag {
  id: number
  name: string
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
  auto_enabled?: boolean
  next_run_on?: string
  last_run_on?: string
}

export type BudgetStatus = "unset" | "normal" | "near" | "over"

export interface BudgetSummary {
  id?: number
  limit_cents?: number
  monthly_limit_cents?: number
  spent_cents: number
  remaining_cents: number
  usage_percent: number
  month_progress_percent: number
  days_remaining: number
  daily_available_cents: number
  status: BudgetStatus
}

export interface CategoryBudget {
  id: number
  category_id: number
  category_name: string
  category_icon: string
  limit_cents: number
  spent_cents: number
  remaining_cents: number
  usage_percent: number
  status: BudgetStatus
}

export interface BudgetsResponse {
  month: string
  monthly: BudgetSummary
  categories: CategoryBudget[]
}

export interface ListResponse<T> {
  items: T[]
}
