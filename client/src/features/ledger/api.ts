import { compressReceiptImage } from "@/lib/receiptImage"
import { invalidateDomainQueries, run, useApiList } from "@/core"
import type { LedgerFilters } from "@/features/transactions"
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
} from "@/types/api"

export { buildLedgerQuery, filtersFromParams, hasActiveFilters, useTransactionsQuery, type LedgerFilters } from "@/features/transactions"

export type LedgerModalMode = "" | "templates" | "recurring" | "csv"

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
  drafts?: QuickEntryDraft[]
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
  const validDrafts = Array.isArray(result.drafts)
    ? result.drafts
        .map((item) => quickEntryDraftSchema.safeParse(item))
        .filter((res): res is { success: true; data: QuickEntryDraft } => res.success && res.data.amount_cents > 0)
        .map((res) => res.data)
    : []
  const draft = validDrafts.length >= 2
    ? validDrafts[0]
    : (result.draft && result.draft.amount_cents > 0 ? quickEntryDraftSchema.parse(result.draft) : null)
  return {
    source: result.source === "ai" ? "ai" : "local",
    draft,
    ...(validDrafts.length >= 2 ? { drafts: validDrafts } : {}),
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

export function exportLedgerCsv(filters: LedgerFilters): ReturnType<typeof download>
export function exportLedgerCsv(start: string, end: string, month?: string): ReturnType<typeof download>
export function exportLedgerCsv(input: LedgerFilters | string, to = "", fallbackMonth = "") {
  const { start, end, month } = typeof input === "string" ? { start: input, end: to, month: fallbackMonth } : input
  const qs = new URLSearchParams()
  if (!start && !end && month) qs.set("month", month)
  if (start) qs.set("start", start)
  if (end) qs.set("end", end)
  if (typeof input !== "string") {
    for (const key of ["type", "account_id", "category_id", "tag", "q", "min_amount_cents", "max_amount_cents"] as const) {
      if (input[key]) qs.set(key, input[key])
    }
  }
  return download(`transactions/export/csv?${qs.toString()}`, "sky-ledger.csv")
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
