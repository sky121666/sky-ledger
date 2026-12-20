export interface CsvAccountBreakdown {
  account_id: number
  account_name: string
  count: number
  amount_cents: number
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
  occurred_on: string
  type: "expense" | "income" | "transfer"
  amount_cents: number
  remark: string
  pay_method: string
  account_name: string
  category_id?: number
  category_name: string
}

export interface CsvCategorySuggestion {
  row_key: string
  text?: string
  category_id: number
  category_name: string
  confidence: number
}

export interface CsvImportResult {
  dry_run?: boolean
  ready_count?: number
  imported: number
  skipped: number
  duplicated?: number
  matched_accounts?: number
  source?: "sky" | "wechat" | "alipay"
  account_breakdown?: CsvAccountBreakdown[]
  conflicts?: CsvConflictItem[]
  preview_rows?: CsvPreviewRow[]
  errors: string[]
}
