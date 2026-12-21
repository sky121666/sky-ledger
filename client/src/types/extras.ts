import { z } from "zod"
import type { AccountType, BudgetSummary, NetWorthSummary, Transaction } from "./core"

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

export interface InventoryCounts {
  all: number
  medicine: number
  expiring: number
  expired: number
  restock: number
}

export interface InventoryResponse {
  items: InventoryItem[]
  counts: InventoryCounts
}

export interface AIProvider {
  id: number
  name: string
  base_url: string
  model: string
  has_api_key: boolean
  api_key_preview: string
  is_default: boolean
  allow_data_upload: boolean
  allow_private_ip: boolean
}

export const quickEntryDraftSchema = z.object({
  type: z.enum(["expense", "income", "transfer"]),
  amount_cents: z.number().int().positive(),
  occurred_on: z.iso.date(),
  remark: z.string(),
  suggested_category_id: z.number().nullable(),
  suggested_category_name: z.string().optional(),
  suggested_account_id: z.number().nullable(),
  suggested_account_name: z.string().optional(),
  suggested_tags: z.array(z.string()).optional(),
  confidence: z.number().optional(),
})

export type QuickEntryDraft = z.infer<typeof quickEntryDraftSchema>

export interface WidgetAlerts {
  expiring_soon_count: number
  expired_count: number
  restock_count: number
  upcoming_bills_count: number
  upcoming_bills_cents: number
}

export interface WidgetsBundle {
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
  top_categories: CategoryRank[]
  recent_transactions: Partial<Transaction>[]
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

export interface BackupEnvelope {
  format: string
  schema_version: number
  exported_at: string
  data: Record<string, unknown>
}

export type NotificationChannelType =
  | "wecom"
  | "dingtalk"
  | "feishu"
  | "email"
  | "wechat_mp"
  | "bark"
  | "webhook"
export type NotificationEvent = "budget_alert" | "inventory_expiry" | "liability_due" | "daily_summary"

export interface NotificationChannel {
  id: number
  type: NotificationChannelType
  name: string
  enabled: boolean
  events: NotificationEvent[]
  schedule_hour: number
  config: Record<string, unknown>
  has_secret: boolean
  secret_preview: string
  last_status: "" | "sent" | "failed"
  last_error: string
  last_sent_at: string
  created_at: string
  updated_at: string
}

export interface NotificationLog {
  id: number
  channel_id: number
  channel_name: string
  channel_type: NotificationChannelType
  event: string
  title: string
  status: "sent" | "failed"
  error: string
  latency_ms: number
  created_at: string
}

export interface NotificationDispatchResult {
  total: number
  sent: number
  failed: number
  skipped: number
}

export interface WebhookToken {
  id: number
  name: string
  token_preview: string
  default_account_id: number
  enabled: boolean
  last_used_at: string
  use_count: number
  created_at: string
}

export interface WebhookTokenCreated {
  token: string
  item: WebhookToken
}

export interface DuplicateIgnoreRule {
  id: number
  type: "expense" | "income" | "transfer"
  account_id: number
  account_name: string
  amount_cents: number
  remark: string
  created_at: string
}
