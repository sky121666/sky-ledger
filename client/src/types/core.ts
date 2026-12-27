export * from "./ledger"

export type ThemeName = "stone" | "zinc"
export type ColorMode = "light" | "dark" | "system"
export type AccentName = "emerald" | "indigo" | "mono" | `#${string}`
export interface ColorTheme {
  id: string
  name: string
  surface_tint: string
  accent: string
  income: string
  expense: string
  warn: string
  chart: string
}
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
  color_theme?: ColorTheme | null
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
  version?: string
  schema_version?: number
  jwt_secret_persistent?: boolean
  secure_transport?: boolean
}

export interface AuthSession {
  token: string
  user: UserProfile
}

export type UpdateChannel = "stable" | "beta"

export interface UpdateAsset {
  name: string
  url: string
  size?: number
  sha256?: string
}

export interface UpdateAssets {
  android_apk?: UpdateAsset
  ios_ipa?: UpdateAsset
  macos_dmg?: UpdateAsset
  windows_exe?: UpdateAsset
}

export interface SystemUpdateStatus {
  current_version: string
  latest_version: string
  has_update: boolean
  release_url: string
  release_notes: string
  checked_at: string
  enabled: boolean
  error?: string
  channel?: UpdateChannel
  published_at?: string
  can_auto_update?: boolean
  rolled_back?: boolean
  assets?: UpdateAssets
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
  category_color?: string
  created_at: string
}

export interface AccountLogsResponse {
  items: AccountLog[]
  total: number
  page: number
  page_size: number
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
  category_color?: string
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
