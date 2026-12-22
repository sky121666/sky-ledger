import { compressReceiptImage } from "./receiptImage"
import { useQuery } from "@tanstack/react-query"
import { invalidateDomainQueries, run, useApiList } from "@/core"
import { api, download } from "@/platform/bridge"
export { deleteLedgerEntryOfflineAware as deleteTransactionById, submitLedgerEntryOfflineAware as submitQuickEntry } from "./syncApi"
export type { BatchUpdateTransactionsPayload, QuickMode, SaveTransactionPayload } from "./syncTypes"
import {
  quickEntryDraftSchema,
  type Account,
  type Category,
  type CsvImportResult,
  type CsvCategorySuggestion,
  type QuickEntryDraft,
  type RecurringItem,
  type Tag,
  type TemplateItem,
  type TransactionsResponse,
} from "@/types/api"

export type LedgerModalMode = "" | "templates" | "recurring" | "csv"

export interface LedgerFilters {
  month: string
  q: string
  type: string
  account_id: string
  category_id: string
  tag: string
  start: string
  end: string
  min_amount_cents: string
  max_amount_cents: string
}

export function filtersFromParams(sp: URLSearchParams, fallbackMonth: string): LedgerFilters {
  const start = sp.get("start") || ""
  const end = sp.get("end") || ""
  const all = sp.get("all") === "1"
  return {
    month: sp.get("month") || (start || end || all ? "" : fallbackMonth),
    q: sp.get("q") || "",
    type: sp.get("type") || "",
    account_id: sp.get("account_id") || "",
    category_id: sp.get("category_id") || "",
    tag: sp.get("tag") || "",
    start,
    end,
    min_amount_cents: sp.get("min_amount_cents") || "",
    max_amount_cents: sp.get("max_amount_cents") || "",
  }
}

export function buildLedgerQuery(filters: LedgerFilters, page: number, pageSize = 30): string {
  const qs = new URLSearchParams()
  Object.entries(filters).forEach(([k, v]) => {
    if (v) qs.set(k, v)
  })
  qs.set("page", String(page))
  qs.set("page_size", String(pageSize))
  return qs.toString()
}

export function hasActiveFilters(filters: LedgerFilters, defaultMonth: string): boolean {
  return Boolean(
    filters.q ||
      filters.type ||
      filters.account_id ||
      filters.category_id ||
      filters.tag ||
      filters.start ||
      filters.end ||
      filters.min_amount_cents ||
      filters.max_amount_cents ||
      filters.month !== defaultMonth,
  )
}

export function useTransactionsQuery(filters: LedgerFilters, page: number, pageSize = 30) {
  const path = `transactions?${buildLedgerQuery(filters, page, pageSize)}`
  return useQuery<TransactionsResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<TransactionsResponse>,
    placeholderData: (prev) => prev,
  })
}

export function useLedgerRefs() {
  const accounts = useApiList<Account>("accounts")
  const expenseCats = useApiList<Category>("categories?type=expense")
  const incomeCats = useApiList<Category>("categories?type=income")
  const tags = useApiList<Tag>("tags")
  return { accounts, expenseCats, incomeCats, tags }
}

export function parseTags(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  )
}

export type QuickEntryRecognizeResult = {
  source: "ai" | "local"
  draft: QuickEntryDraft | null
  message?: string
}

export async function recognizeQuickEntry(
  text: string,
  image?: File | { image_base64: string; mime_type: string } | null,
): Promise<QuickEntryRecognizeResult> {
  const body: Record<string, string> = { text: text.trim() }
  if (image) {
    const receipt = image instanceof File ? await compressReceiptImage(image) : image
    body.image_base64 = receipt.image_base64
    body.mime_type = receipt.mime_type
  }
  const result = (await api("ai/quick-entry", "POST", body)) as QuickEntryRecognizeResult
  return {
    source: result.source === "ai" ? "ai" : "local",
    draft: result.draft && result.draft.amount_cents > 0 ? quickEntryDraftSchema.parse(result.draft) : null,
    message: result.message,
  }
}

export { batchDeleteTransactions, batchUpdateTransactions } from "./batchTransactions"

export function useLibraryItems(mode: "templates" | "recurring") {
  return useApiList<TemplateItem | RecurringItem>(mode)
}

export function applyLibraryItem(mode: "templates" | "recurring", id: number) {
  const suffix = mode === "templates" ? "/apply" : "/execute"
  return run(() => api(`${mode}/${id}${suffix}`, "POST", {}), undefined, mode)
}

export function deleteLibraryItem(mode: "templates" | "recurring", id: number) {
  return run(async () => {
    await api(`${mode}/${id}`, "DELETE")
    return "已删除"
  }, undefined, mode)
}

export function exportLedgerCsv(start: string, end: string, month = "") {
  const qs = new URLSearchParams()
  if (!start && !end && month) qs.set("month", month)
  if (start) qs.set("start", start)
  if (end) qs.set("end", end)
  return run(async () => {
    await download(`transactions/export/csv?${qs.toString()}`, "sky-ledger.csv")
    return "已开始导出"
  })
}

export function decodeCsvBytes(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder("gb18030").decode(buffer)
  }
}

type CsvRequest = import("@/types/csv").CsvChoices & { csv_content: string }

export function previewLedgerCsv(input: CsvRequest): Promise<CsvImportResult> {
  return api("transactions/import/csv", "POST", { ...input, dry_run: true })
}

export async function importLedgerCsv(input: CsvRequest, preview_token: string): Promise<CsvImportResult> {
  if (!preview_token) throw new Error("请先重新预检")
  const result = await api("transactions/import/csv", "POST", { ...input, dry_run: false, preview_token })
  await invalidateDomainQueries("transactions/import")
  return result
}

export function classifyCsvCategories(
  type: "expense" | "income",
  items: Array<{ row_key: string; text: string }>,
): Promise<{ available: boolean; suggestions: CsvCategorySuggestion[]; message?: string }> {
  return api("ai/classify-categories", "POST", {
    type,
    items: items.map(({ row_key, text }) => ({ row_key, text })),
  })
}
