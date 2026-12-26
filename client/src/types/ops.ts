export interface BackupEnvelope {
  format: string
  schema_version: number
  exported_at: string
  data: Record<string, unknown>
}

export type NotificationChannelType = "wecom" | "dingtalk" | "feishu" | "email" | "wechat_mp" | "bark" | "webhook" | "telegram"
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
