import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { Pager } from "@/components/bento"
import { Button, useConfirm } from "@/components/ui"
import type { Account } from "@/types/api"
import type { CsvBatch, CsvBatchRow, CsvUndoResult } from "@/types/csv"
import { batchPageSize, batchPath, csvBatch, csvBatches, restoreCsvRow, undoCsvBatch, validUndoToken, type CsvRestore } from "./csvBatchApi"
import { CsvSummary } from "./CsvPreviewPanel"
import { CsvAccountSelect, CsvRow, CsvRows, csvSources } from "./CsvRow"
import { previewWarning, useCsvPreview } from "./useCsvPreview"

function BatchLabel({ batch }: { batch: CsvBatch }) {
  return <div className="grid gap-1 text-left text-xs leading-relaxed">
    <strong className="text-[13px]">#{batch.id} · {csvSources[batch.source]}</strong>
    <span className="text-[var(--muted)]">{batch.created_at.replace("T", " ").slice(0, 19)}</span>
    <span>导入 {batch.imported} 笔 · 跳过 {batch.skipped} 笔 · 已撤销 {batch.undone} 笔</span>
  </div>
}

type Props = {
  initialId: number
  accounts: Account[]
  busy: boolean
  setBusy: (busy: boolean) => void
  onBack: () => void
  onChanged: () => void
}

export function CsvBatchHistory({ initialId, accounts, busy, setBusy, onBack, onChanged }: Props) {
  const [id, setId] = useState(initialId)
  const [page, setPage] = useState(1)
  const [recover, setRecover] = useState<CsvRestore | null>(null)
  const [undoResult, setUndoResult] = useState<CsvUndoResult>()
  const [message, setMessage] = useState("")
  const confirm = useConfirm()
  const list = useQuery({ queryKey: [batchPath, page], queryFn: () => csvBatches(page), enabled: !id, staleTime: 0, gcTime: 0 })
  const detail = useQuery({ queryKey: [`${batchPath}/${id}`], queryFn: () => csvBatch(id), enabled: !!id, staleTime: 0, gcTime: 0 })
  const query = id ? detail : list
  const rows = detail.data?.preview_rows ?? []
  const undoable = rows.filter((row) => row.can_undo).length
  const undoToken = detail.data?.id === id ? detail.data.undo_token : undefined
  const canUndo = !busy && undoable > 0 && validUndoToken(undoToken) && detail.fetchStatus === "idle" && !detail.error
  const preview = useCsvPreview(recover, restoreCsvRow)
  const planned = preview.result?.preview_rows?.[0]
  const warning = preview.result ? previewWarning(preview.result) : ""
  const canRestore = recover && !warning && planned?.status === "ready" && preview.result?.ready_count === 1 &&
    planned.row_key === recover.row_key && (!recover.account_id || planned.account_id === recover.account_id)

  function view(batchId: number) {
    setId(batchId)
    setRecover(null)
    setUndoResult(undefined)
    setMessage("")
  }

  async function undo() {
    // Keep the token from the rows the user saw, even if the query refreshes during confirmation.
    const token = undoToken
    if (!canUndo || !token || !await confirm({
      title: `撤销批次 #${id} 的未修改记录？`,
      description: `将删除 ${undoable} 笔流水并回滚账户余额。已修改、已删除或有批次外关联的记录会跳过。批次或可撤销记录如有变化，需重新确认。`,
      destructive: true, confirmLabel: "确认撤销",
    })) return
    setBusy(true)
    setMessage("")
    setUndoResult(undefined)
    try {
      setUndoResult(await undoCsvBatch(id, token))
      onChanged()
    } catch (error) {
      const reason = error instanceof Error && error.message ? error.message : "撤销失败"
      setMessage(reason.includes("重新确认") ? reason : `${reason}。请核对刷新后的批次详情，重新确认撤销。`)
      void detail.refetch()
    } finally {
      setBusy(false)
    }
  }

  async function restore() {
    if (busy || !canRestore || !recover || !preview.result?.preview_token) return
    setBusy(true)
    try {
      const result = await restoreCsvRow(recover, preview.result.preview_token)
      view(result.batch_id || id)
      setMessage(`本次恢复入账 ${result.imported} 笔，跳过 ${result.skipped} 笔`)
      onChanged()
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : "恢复失败"}。请核对最新预检后再次确认。`)
      setRecover({ ...recover })
      void detail.refetch()
    } finally {
      setBusy(false)
    }
  }

  function beginRestore(row: CsvBatchRow) {
    setMessage("")
    setUndoResult(undefined)
    setRecover({ id, row_key: row.row_key })
  }

  return (
    <div className="grid min-w-0 gap-3 text-[13px]">
      <div className="flex flex-wrap justify-between gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>返回导入</Button>
        {!!id && <Button size="sm" variant="soft" disabled={busy} onClick={() => view(0)}>全部批次</Button>}
      </div>
      {message && <span role="status">{message}</span>}
      {query.isLoading && <span role="status">正在加载批次…</span>}
      {query.error && <div role="alert" className="text-[var(--danger)]">
        {query.error.message} <Button size="sm" onClick={() => void query.refetch()}>重试</Button>
      </div>}
      {!id && list.data && <>
        {!list.data.items.length && <span className="text-[var(--muted)]">还没有导入批次</span>}
        {list.data.items.map((batch) => (
          <button type="button" className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-[var(--slot)] p-3"
            key={batch.id} onClick={() => view(batch.id)}>
            <BatchLabel batch={batch} /><ChevronRight size={16} />
          </button>
        ))}
        <Pager page={page} size={batchPageSize} total={list.data.total} onChange={setPage} />
      </>}
      {!!id && detail.data && <BatchLabel batch={detail.data} />}
      {recover && <div className="grid min-w-0 gap-3">
        <strong>恢复单笔记录</strong>
        <span>将生成新批次并更新余额。若原记录已手动补记，请取消恢复。</span>
        <CsvAccountSelect label="恢复入账账户" accounts={accounts} disabled={busy}
          value={recover.account_id ?? planned?.account_id} onChange={(account_id) => setRecover({ ...recover, account_id })} />
        {preview.loading && <span role="status">正在预检恢复记录…</span>}
        {preview.error && <div role="alert">{preview.error} <Button size="sm" onClick={() => setRecover({ ...recover })}>重新预检</Button></div>}
        {preview.result && <CsvSummary preview={preview.result} />}
        {planned && <CsvRow row={planned} />}
        {warning && <span role="alert">{warning}</span>}
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={busy} onClick={() => view(id)}>取消恢复</Button>
          <Button variant="primary" loading={busy} disabled={!canRestore} onClick={() => void restore()}>确认恢复</Button>
        </div>
      </div>}
      {!!id && detail.data && !recover && <>
        {undoable > 0 && !validUndoToken(undoToken) && !detail.error && <div role="alert">
          缺少撤销凭据，请刷新后重新确认。
          <Button size="sm" disabled={detail.isFetching} onClick={() => void detail.refetch()}>刷新批次详情</Button>
        </div>}
        <Button variant="danger" loading={busy} disabled={!canUndo}
          onClick={() => void undo()}>撤销未修改记录 ({undoable} 笔)</Button>
        {undoResult && <div role="status">
          本次撤销 {undoResult.undone} 笔，跳过 {undoResult.skipped} 笔
          {undoResult.errors?.map((error, i) => <div key={i} className="text-[var(--muted)]">{error}</div>)}
        </div>}
        <CsvRows rows={rows} source={detail.data.source} renderRow={(row) => <>
          {row.current_reason && row.current_reason !== row.reason && <span className="text-[var(--ink)]">{row.current_reason}</span>}
          {row.can_undo && <span>可撤销</span>}
          {row.can_restore && <Button variant="accent" size="sm" disabled={busy || detail.isFetching || !!detail.error}
            onClick={() => beginRestore(row)}>恢复第 {row.line_no} 行</Button>}
        </>} />
      </>}
    </div>
  )
}
