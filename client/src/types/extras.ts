import type { AccountType, BudgetSummary, NetWorthSummary, TxType } from "./core"

export * from "./ai"
export * from "./ops"

export interface LiabilitiesOverview {
  active_plans_count: number
  total_remaining_debt_cents: number
  monthly_due_cents: number
  receivable_cents: number
  payable_cents: number
}

export interface InstallmentPlan {
  id: number
  name: string
  account_id: number | null
  account_name: string
  total_cents: number
  remaining_cents: number
  installment_cents: number
  total_periods: number
  paid_periods: number
  due_day: number
  next_due_date: string
  status: "active" | "paid"
  note: string
}

export interface LendingRecord {
  id: number
  lending_id: number
  amount_cents: number
  account_id: number | null
  occurred_on: string
  remark: string
}

export interface LendingItem {
  id: number
  direction: "lent" | "borrowed"
  counterparty: string
  principal_cents: number
  remaining_cents: number
  due_date: string
  status: "open" | "settled"
  note: string
  records: LendingRecord[]
}

export interface AnalyticsOverview {
  period: "month" | "year"
  value: string
  income_cents: number
  expense_cents: number
  balance_cents: number
  savings_rate_bps: number
  tx_count: number
  prev_income_cents: number
  prev_expense_cents: number
}

export interface CategoryRank {
  category_id: number | null
  name: string
  icon: string
  category_color?: string
  amount_cents: number
  percent: number
  tx_count?: number
}

export interface TrendPoint {
  label?: string
  date?: string
  income_cents: number
  expense_cents: number
  balance_cents?: number
  tx_count?: number
}

export type ExpiryStatus = "expired" | "expiring_soon" | "future" | "no_expiry"

export interface InventoryBatch {
  id: number
  item_id: number
  quantity: number
  unit: string
  opened_on: string
  expires_on: string
  days_until_expiry: number | null
  status: ExpiryStatus
  location: string
  note: string
}

export interface InventoryItem {
  id: number
  name: string
  category: string
  is_medicine: boolean
  barcode: string
  unit: string
  needs_restock: boolean
  snoozed_until: string
  note: string
  image_url?: string
  total_quantity: number
  earliest_expiry: string
  urgency_status: ExpiryStatus
  batches: InventoryBatch[]
}

export interface InventoryCounts { all: number; medicine: number; expiring: number; expired: number; restock: number }

export interface InventoryResponse {
  items: InventoryItem[]
  counts: InventoryCounts
}

export interface WidgetAlerts {
  expiring_soon_count: number
  expired_count: number
  restock_count: number
  upcoming_bills_count: number
  upcoming_bills_cents: number
}

export interface WidgetRecentTransaction {
  id: number
  client_key?: string
  type: TxType
  amount_cents: number
  occurred_on: string
  remark: string
  category_name: string
  category_icon: string
  category_color?: string
  account_name: string
  to_account_name: string
  refund_of_id?: number | null
  refunded_cents?: number
}

export interface WidgetsBundle {
  prev_month_income_cents?: number
  prev_month_expense_cents?: number
  active_days?: number
  streak_days?: number
  goals_preview?: Array<{ id: number; name: string; target_cents: number; saved_cents: number; due_on: string; completed: boolean }>
  month: string
  updated_at: string
  today_expense_cents: number
  month_income_cents: number
  month_expense_cents: number
  month_balance_cents: number
  tx_count: number
  savings_rate_bps: number
  budget: BudgetSummary
  sparkline_7d: TrendPoint[]
  month_trend?: TrendPoint[]
  top_categories: CategoryRank[]
  recent_transactions: WidgetRecentTransaction[]
  net_worth: NetWorthSummary
  accounts_preview: Array<{
    id: number
    name: string
    type: AccountType
    icon: string
    balance_cents: number
    is_liability: boolean
  }>
  alerts: WidgetAlerts
}
