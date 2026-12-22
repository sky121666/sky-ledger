export type CsvSource = "wechat" | "alipay" | "sky"

export interface CsvChoices {
  default_account_id: number
  auto_match_account: boolean
  skip_manual_duplicates: boolean
  force_row_keys: string[]
  restore_row_keys: string[]
  account_overrides: Record<string, number>
  category_overrides: Record<string, number>
}

export interface CsvAccountBreakdown {
  account_id: number
  account_name: string
  count: number
  amount_cents: number
  income_cents: number
  expense_cents: number
}

export interface CsvConflictItem {
  row_key: string
  occurred_on: string
  type: "expense" | "income" | "transfer"
  amount_cents: number
  remark: string
  pay_method: string
  account_name: string
  existing_id: number
  existing_remark: string
  existing_account_name: string
  score: number
  reason: string
}

export interface CsvPreviewRow {
  row_key: string
  line_no: number
  occurred_on: string
  type: "expense" | "income" | "transfer" | ""
  amount_cents: number
  remark: string
  pay_method: string
  account_id: number
  account_name: string
  account_match: "auto" | "default" | "manual" | "ambiguous" | "file" | ""
  category_id?: number
  category_name: string
  status: "ready" | "imported" | "account_required" | "duplicate" | "existing" | "recoverable" | "skipped" | "invalid"
  reason: string
  transaction_id?: number
  original_batch_id?: number
}

export interface CsvCategorySuggestion {
  row_key: string
  category_id: number
  category_name: string
  confidence: number
}

export interface CsvImportResult {
  dry_run: boolean
  preview_token?: string
  batch_id?: number
  unresolved_count: number
  ready_count: number
  imported: number
  skipped: number
  duplicated: number
  matched_accounts: number
  source: CsvSource
  account_breakdown: CsvAccountBreakdown[]
  conflicts: CsvConflictItem[]
  preview_rows: CsvPreviewRow[]
  errors: string[]
}

export interface CsvBatch {
  id: number
  source: CsvSource
  created_at: string
  imported: number
  skipped: number
  duplicated: number
  undone: number
}

export interface CsvBatchPage {
  items: CsvBatch[]
  total: number
  page: number
  page_size: number
}

export interface CsvBatchRow extends CsvPreviewRow {
  can_restore: boolean
  can_undo: boolean
  current_reason: string
}

export interface CsvBatchDetail extends CsvBatch {
  undo_token: string
  preview_rows: CsvBatchRow[]
}

export interface CsvUndoResult {
  undone: number
  skipped: number
  errors: string[]
}
