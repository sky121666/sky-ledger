import { invalidateDomainQueries } from "@/core"
import { api } from "@/platform/bridge"
import type { CsvBatchPage, CsvBatchDetail, CsvImportResult, CsvUndoResult } from "@/types/csv"

export const batchPath = "transactions/import/batches"
export const batchPageSize = 30

export function csvBatches(page: number): Promise<CsvBatchPage> {
  return api(`${batchPath}?page=${page}&page_size=${batchPageSize}`)
}

export function csvBatch(id: number): Promise<CsvBatchDetail> {
  return api(`${batchPath}/${id}`)
}

export function validUndoToken(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

export async function undoCsvBatch(id: number, undo_token: string): Promise<CsvUndoResult> {
  if (!validUndoToken(undo_token)) throw new Error("请刷新批次详情后重新确认")
  const result = await api(`${batchPath}/${id}/undo`, "POST", { undo_token })
  await invalidateDomainQueries("transactions/import")
  return result
}

export type CsvRestore = { id: number; row_key: string; account_id?: number }

export async function restoreCsvRow({ id, ...input }: CsvRestore, token?: string): Promise<CsvImportResult> {
  const result = await api(`${batchPath}/${id}/restore`, "POST",
    token ? { ...input, dry_run: false, preview_token: token } : { ...input, dry_run: true })
  if (token) await invalidateDomainQueries("transactions/import")
  return result
}
