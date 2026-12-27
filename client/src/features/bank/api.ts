import { api, request } from "@/platform/bridge"

export const columnLabels = {
  date: "交易日期", amount: "金额", direction: "收支方向", income: "收入", expense: "支出", remark: "摘要或商户", reference: "交易流水号", payment_method: "支付方式",
}
export type Column = keyof typeof columnLabels
export type Mapping = Partial<Record<Column, number>>
export type Inspection = {
  format: string
  headers: string[]
  header_row: number
  columns: Mapping
  payment_channel?: string
  start_on?: string
  end_on?: string
}

export type BankRequest = {
  account_id: number
  content: string
  header_row: number
  columns: Mapping
  start_on: string
  end_on: string
  positive_expense: boolean
  closing_cents: number
}

type Entry = {
  occurred_on: string
  type: "expense" | "income"
  amount_cents: number
  remark: string
  reference: string
  prior_report_id?: number
}
export type BankLine = Entry & {
  line_no: number
  status: "matched" | "missing" | "duplicate"
  reason: string
  locked: boolean
  recommended_id?: number
  category_id?: number
  category_name?: string
  payment_method?: string
  payment_channel?: string
  suggested_account_id?: number
  account_id?: number
  transaction_id?: number
  action?: "link" | "ignore" | "create"
  released_at?: string
}
export type BankTx = Entry & {
  id: number
  source: string
  updated_at: string
  status: "matched" | "extra" | "duplicate" | "previous" | "linked"
}
export type Summary = {
  id: number
  account_id: number
  account_name: string
  start_on: string
  end_on: string
  closing_cents: number
  ledger_cents: number
  difference_cents: number
  imported: number
  created_at: string
}
export type Report = Summary & {
  format: string
  payment_channel?: string
  is_debt: boolean
  before_cents: number
  outside_count: number
  lines: BankLine[]
  transactions: BankTx[]
  preview_token?: string
  expires_at?: string
}
export type Choice = "create" | "ignore" | number
export type Choices = Record<number, Choice>
export type LineAccounts = Record<number, number>
export type Plan = { input: BankRequest, report: Report }

export async function encodeFile(file: File) {
  if (!file.size || file.size > 4 * 1024 * 1024) throw Error("请选择 4 MiB 以内的非空文件")
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

export function inspect(content: string, header_row: number): Promise<Inspection> {
  return api("bank/inspect", "POST", { content, header_row })
}

export async function preview(input: BankRequest): Promise<Plan> {
  const report: Report = await api("bank/preview", "POST", input)
  if (!report.preview_token?.trim() || report.account_id !== input.account_id || report.start_on !== input.start_on ||
    report.end_on !== input.end_on || report.closing_cents !== input.closing_cents || !report.lines.length) {
    throw Error("预览信息不完整，请重新核对")
  }
  return { input, report }
}

export function commit({ input, report }: Plan, choices: Choices, lineAccounts?: LineAccounts): Promise<Report> {
  const decisions = report.lines.map((line) => {
    const { line_no } = line
    const action = choices[line_no]
    if (typeof action === "number") return { line_no, action: "link", transaction_id: action }
    const dec: Record<string, unknown> = { line_no, action }
    if (action === "create") {
      const target = lineAccounts?.[line_no]
      if (target && (line.payment_method || line.suggested_account_id || target !== report.account_id)) dec.account_id = target
      if (line.payment_channel) dec.payment_channel = line.payment_channel
    }
    return dec
  })
  return api("bank/confirm", "POST", { ...input, preview_token: report.preview_token, decisions })
}

export const reportPath = "bank/reports"

export async function listReports(page: number): Promise<{ items: Summary[], total: number }> {
  return (await request(`${reportPath}?page=${page}&page_size=12`)).json()
}

export async function detail(id: number): Promise<Report> {
  return (await request(`${reportPath}/${id}`)).json()
}

export function release(id: number, transaction_id: number): Promise<Report> {
  return api(`${reportPath}/${id}/unlink`, "POST", { transaction_id })
}
