import type { QuickEntryDraft } from "@/types/api"

export type SmartIntent = { raw: string } & (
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
