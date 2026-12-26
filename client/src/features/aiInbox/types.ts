import type { QuickEntryDraft } from "@/types/api"

export type SmartIntent = { raw: string } & (
  | { kind: "ask"; question: string }
  | { kind: "lending"; direction: "lent" | "borrowed"; counterparty: string; amountCents: number }
  | { kind: "installment"; name: string; periods: number; totalCents: number; installmentCents: number }
  | { kind: "inventory"; name: string; isMedicine: boolean; qty: number; unit: string; expiresOn: string; expenseCents: number }
  | { kind: "aa_expense"; tag: "AA" | "待报销"; amountCents: number }
  | { kind: "transaction"; income: boolean; amountCents: number }
)

export type AiQueueStatus = "queued" | "running" | "ready" | "failed"
export type AiRiskTag = "duplicate" | "large" | "account_missing" | "local_fallback" | "transfer"

export interface AiQueueItem {
  id: string
  text: string
  status: AiQueueStatus
  thumbDataUrl?: string
  draft?: QuickEntryDraft
  risks: AiRiskTag[]
  message?: string
}

export interface AiInboxSnapshot {
  items: AiQueueItem[]
  runningCount: number
  readyCount: number
  failedCount: number
  cleanReadyIds: string[]
}

export interface QuickAskDetail {
  id: number
  type: "income" | "expense"
  amount_cents: number
  occurred_on: string
  remark: string
  account_name: string
  refund_of_id: number | null
}

export interface QuickAskIntent {
  start_on: string
  end_on: string
  metric: "income" | "expense" | "balance"
  keyword: string
}

export interface QuickAskResult {
  source: "local" | "ai"
  message?: string
  intent: QuickAskIntent
  answer: {
    income_cents: number; expense_cents: number; balance_cents: number; tx_count: number; refund_count: number
    match: "all" | "category" | "keyword"; amount_cents: number; items: QuickAskDetail[]
  }
}

export interface RulePreviewItem {
  id: number; updated_at: string; preview_token: string; remark: string; category_name: string
}
export interface SubCandidate {
  name: string; amount_cents: number; frequency: "weekly" | "monthly" | "yearly"; anchor_on: string
  last_on: string; next_on: string
}
export type ProactiveDigestItem = {
  key: string; title: string; sub: string; amountCents?: number; actionLabel: string
} & (
  | { kind: "rules"; count: number }
  | { kind: "subscription"; candidate: SubCandidate }
  | { kind: "expiring"; id: number; imageUrl?: string }
  | { kind: "price_rise" | "large" | "over_budget"; href: string }
)
