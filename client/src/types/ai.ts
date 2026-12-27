export interface AIProvider {
  id: number
  name: string
  base_url: string
  model: string
  has_api_key: boolean
  api_key_preview: string
  is_default: boolean
  is_vision?: boolean
  allow_data_upload: boolean
  allow_private_ip: boolean
}

export interface QuickEntryDraft {
  type: "expense" | "income" | "transfer"
  amount_cents: number
  occurred_on: string
  remark: string
  suggested_category_id: number | null
  suggested_account_id: number | null
  suggested_category_name?: string
  suggested_account_name?: string
  suggested_tags?: string[]
  confidence?: number
}

function parseDraft(input: unknown): QuickEntryDraft {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("无效记账草稿")
  const { type, amount_cents, occurred_on, remark, suggested_category_id, suggested_account_id,
    suggested_category_name, suggested_account_name, suggested_tags, confidence } = input as QuickEntryDraft
  if ((type !== "expense" && type !== "income" && type !== "transfer") ||
    !Number.isSafeInteger(amount_cents) || amount_cents <= 0 || typeof remark !== "string" ||
    typeof occurred_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(occurred_on) ||
    !Number.isFinite(Date.parse(occurred_on)) || new Date(occurred_on).toISOString().slice(0, 10) !== occurred_on ||
    ![suggested_category_id, suggested_account_id].every(id => id === null || Number.isFinite(id)) ||
    ![suggested_category_name, suggested_account_name].every(name => name === undefined || typeof name === "string") ||
    (suggested_tags !== undefined && (!Array.isArray(suggested_tags) || [...suggested_tags].some(tag => typeof tag !== "string"))) ||
    (confidence !== undefined && !Number.isFinite(confidence))) throw Error("无效记账草稿")
  const draft: QuickEntryDraft = { type, amount_cents, occurred_on, remark, suggested_category_id, suggested_account_id }
  if (suggested_category_name !== undefined) draft.suggested_category_name = suggested_category_name
  if (suggested_account_name !== undefined) draft.suggested_account_name = suggested_account_name
  if (suggested_tags !== undefined) draft.suggested_tags = [...suggested_tags]
  if (confidence !== undefined) draft.confidence = confidence
  return draft
}

export interface ReportAiSummary {
  source: "ai" | "local"
  scope: "month" | "year"
  period: string
  headline: string
  highlights: string[]
  suggestions: string[]
  message?: string
}

export const quickEntryDraftSchema = {
  parse: parseDraft,
  safeParse(input: unknown) {
    try { return { success: true, data: parseDraft(input) } as const }
    catch (error) { return { success: false, error } as const }
  },
}
