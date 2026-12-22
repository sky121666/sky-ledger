import { useEffect, useMemo, useRef, useState } from "react"
import type { CsvChoices, CsvImportResult } from "@/types/csv"
import { decodeCsvBytes, importLedgerCsv, previewLedgerCsv } from "./api"

function errorText(error: unknown) {
  return error instanceof Error && error.message ? error.message : "请求失败"
}

export function previewWarning(result: CsvImportResult, choices?: CsvChoices) {
  const rows = result.preview_rows ?? []
  if (result.unresolved_count || rows.some((row) => row.status === "account_required")) return "请先为待确认的账单行选择账户"
  if (!result.preview_token?.trim() || !result.dry_run) return "缺少预检凭据，请重新预检"
  const ready = rows.filter((row) => row.status === "ready")
  if (ready.length !== result.ready_count || rows.length !== ready.length + result.skipped) return "预检统计与明细不一致，请重新预检"
  if (choices) {
    const byKey = new Map(rows.map((row) => [row.row_key, row]))
    const forced = new Set(choices.force_row_keys)
    const conflicts = new Set((result.conflicts ?? []).map((item) => item.row_key))
    const mismatch = [...choices.force_row_keys, ...choices.restore_row_keys].some((key) => byKey.get(key)?.status !== "ready")
      || (result.source === "sky" && ready.some((row) => forced.has(row.row_key) !== conflicts.has(row.row_key)))
      || Object.entries(choices.account_overrides).some(([key, id]) => byKey.get(key)?.account_id !== id)
      || ready.some((row) => Object.hasOwn(choices.category_overrides, row.row_key) && choices.category_overrides[row.row_key] !== row.category_id)
    if (mismatch) return "选择与预检结果不一致，请调整或重置行选择后再次确认"
  }
  return ""
}

// Store the actual immutable input with its response. Even before effect cleanup an
// older result can be displayed for reference, but it can never authorize a write.
export function useCsvPreview<T>(input: T | null, load: (input: T) => Promise<CsvImportResult>, session = 0) {
  const [last, setLast] = useState<{ session: number; input: T; result?: CsvImportResult; error?: string }>()
  useEffect(() => {
    if (!input) {
      setLast(undefined)
      return
    }
    let ignore = false
    void load(input).then(
      (result) => { if (!ignore) setLast({ session, input, result }) },
      (error) => { if (!ignore) setLast((prev) => ({ session, input, result: prev?.session === session ? prev.result : undefined, error: errorText(error) })) },
    )
    return () => { ignore = true }
  }, [input, load, session])
  const current = input && last?.session === session && last.input === input ? last : undefined
  return {
    result: current?.error === undefined ? current?.result : undefined,
    previous: input && last?.session === session ? last.result : undefined,
    loading: !!input && !current,
    error: current?.error,
  }
}

function resetRows() {
  return { force_row_keys: [], restore_row_keys: [], category_overrides: {}, account_overrides: {} }
}

export function useCsvImport(defaultId: number, done: (result: CsvImportResult) => void) {
  const [selection, setSelection] = useState<CsvChoices>({
    default_account_id: 0, auto_match_account: true, skip_manual_duplicates: true, ...resetRows(),
  })
  const [file, setFile] = useState<{ name: string; text?: string; error?: string; id: number }>()
  const readId = useRef(0)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [notice, setNotice] = useState("")
  const choices = useMemo(() => ({
    ...selection, default_account_id: selection.default_account_id || defaultId,
  }), [selection, defaultId])
  const input = useMemo(() => file?.text && choices.default_account_id
    ? { ...choices, csv_content: file.text } : null, [file, choices])
  const preview = useCsvPreview(input, previewLedgerCsv, file?.id)
  const warning = preview.result ? previewWarning(preview.result, choices) : ""
  const canSubmit = !busy && !warning && (preview.result?.ready_count ?? 0) > 0

  const change = (patch: Partial<CsvChoices>) => {
    setSelection((prev) => ({ ...prev, ...patch }))
    setNotice("")
  }
  const readFile = async (value: File) => {
    const id = ++readId.current
    const name = value.name
    setFile({ id, name })
    change(resetRows())
    try {
      const text = decodeCsvBytes(await value.arrayBuffer())
      if (!text.trim()) throw new Error("文件内容为空")
      if (id === readId.current) setFile({ id, name, text })
    } catch (error) {
      if (id === readId.current) setFile({ id, name, error: errorText(error) })
    }
  }

  const submit = async () => {
    if (!canSubmit || !input || !preview.result?.preview_token || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const result = await importLedgerCsv(input, preview.result.preview_token)
      setFile(undefined)
      change(resetRows())
      done(result)
    } catch (error) {
      // The shared bridge exposes only the server message. Renew the preview on
      // any failed submission, including a 409, without retrying the write.
      setNotice(`${errorText(error)}。请核对最新预检和批次历史，再次确认。`)
      setSelection((prev) => ({ ...prev }))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return {
    file, readFile, choices, change, reset: () => change(resetRows()), submit, busy, canSubmit, warning, notice,
    loading: (!!file && !file.text && !file.error) || preview.loading,
    error: file?.error || preview.error, result: preview.result, display: preview.previous,
  }
}
