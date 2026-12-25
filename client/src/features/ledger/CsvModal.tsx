import { useId, useRef, useState } from "react"
import { Download, FileSpreadsheet, History, Upload } from "lucide-react"
import { Button, Field, ResponsiveModal, Switch } from "@/components/ui"
import { useApp } from "@/core"
import { exportError, notifyExport } from "@/lib/exportReceipt"
import type { Account, CsvImportResult } from "@/types/api"
import { exportLedgerCsv, type LedgerFilters } from "./api"
import { CsvAiCategoryPanel } from "./CsvAiCategoryPanel"
import { CsvBatchHistory } from "./CsvBatchHistory"
import { CsvPreviewPanel } from "./CsvPreviewPanel"
import { CsvAccountSelect } from "./CsvRow"
import { useCsvImport } from "./useCsvPreview"

export function CsvModal({ accounts, filters, month, start, end, close }: {
  accounts: Account[]
  filters?: LedgerFilters
  month?: string
  start: string
  end: string
  close: () => void
}) {
  const active = accounts.filter((a) => !a.is_archived)
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const [history, setHistory] = useState<number | null>(null)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [receipt, setReceipt] = useState<CsvImportResult>()
  const [exporting, setExporting] = useState(false)
  const [exportFailure, setExportFailure] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const csv = useCsvImport(active[0]?.id ?? 0, setReceipt)
  const { choices, busy, change, file, display } = csv
  const isSky = (csv.result ?? display)?.source === "sky"
  const skyWarningId = useId()
  const validAccount = active.some((a) => a.id === choices.default_account_id)
  const locked = busy || historyBusy
  const canSubmit = csv.canSubmit && validAccount
  const handleExport = async () => {
    setExportFailure("")
    setExporting(true)
    try {
      notifyExport(await (filters ? exportLedgerCsv(filters) : exportLedgerCsv(start, end, month)), "流水 CSV")
    } catch (error) {
      setExportFailure("导出流水失败，" + exportError(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <ResponsiveModal title={history !== null ? "导入批次" : receipt ? "导入完成" : "导入与导出"}
      footer={history === null && !receipt && (
        <Button className="w-full" variant="primary" size="lg" disabled={!canSubmit} loading={busy} onClick={() => void csv.submit()}
          aria-describedby={isSky ? skyWarningId : undefined}>
          <Upload size={15} />{csv.result ? `确认导入 (${csv.result.ready_count ?? 0} 笔)` : "导入 CSV"}
        </Button>
      )}
      onClose={() => { if (!locked) close() }} className="w-[min(94vw,560px)]">
      {history !== null && <CsvBatchHistory initialId={history} accounts={active} busy={historyBusy}
        setBusy={setHistoryBusy} onBack={() => setHistory(null)} onChanged={() => change({})} />}
      {receipt && history === null && (
        <div className="grid gap-3 text-sm">
          <div role="status">
            {receipt.batch_id && `批次 #${receipt.batch_id} · `}已导入 {receipt.imported} 笔，跳过 {receipt.skipped} 笔
          </div>
          {receipt.errors?.length > 0 && <span className="text-[var(--danger)]">{receipt.errors[0]}</span>}
          <Button variant="accent" onClick={() => setHistory(receipt.batch_id ?? 0)}>查看批次明细</Button>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setReceipt(undefined)}>继续导入</Button>
            <Button variant="primary" onClick={close}>完成</Button>
          </div>
        </div>
      )}
      <div hidden={history !== null || !!receipt}>
        <div className="grid min-w-0 gap-3 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--muted)]">微信、支付宝或 sky-ledger.csv</span>
            <Button variant="soft" size="sm" disabled={busy} onClick={() => setHistory(0)}>
              <History size={15} /> 批次历史
            </Button>
          </div>

          <Field label="兜底账户">
            <CsvAccountSelect label="兜底账户" accounts={active} onChange={(id) => change({ default_account_id: id })}
              value={choices.default_account_id} disabled={busy || !active.length} />
          </Field>
          {!validAccount && <span role="alert">{active.length ? "原账户不可用，请重选兜底账户" : "请先创建可用账户"}</span>}
          {isSky ? (
            <span className="-mt-1 text-xs leading-relaxed text-[var(--muted)]">
              标准 CSV 优先使用文件中的账户，未指定时使用兜底账户。
            </span>
          ) : (
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-1 text-xs font-medium">以下选项仅适用于微信和支付宝账单</legend>
              <label className="flex min-h-9 items-center justify-between gap-2">
                根据支付方式自动匹配账户
                <Switch disabled={busy} checked={choices.auto_match_account} onCheckedChange={(auto_match_account) => change({ auto_match_account })} />
              </label>
              {validAccount && <span className="text-xs leading-relaxed text-[var(--muted)]">
                {choices.auto_match_account
                  ? "未匹配时使用兜底账户。系统会核对银行名、卡种和尾号，信息有歧义时请逐行选择账户。"
                  : "微信和支付宝流水使用兜底账户，已单独指定账户的行除外。"}
              </span>}
              <label className="flex min-h-9 items-center justify-between gap-2">
                默认跳过疑似重复的流水
                <Switch disabled={busy} checked={choices.skip_manual_duplicates}
                  onCheckedChange={(skip_manual_duplicates) => change({ skip_manual_duplicates, force_row_keys: [] })} />
              </label>
              {!choices.skip_manual_duplicates && <span className="text-xs text-[var(--warn)]">
                微信和支付宝账单中的相似手记可能重复入账。已有的同平台订单仍会跳过。
              </span>}
            </fieldset>
          )}
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" disabled={busy}
            onChange={(event) => {
              const selected = event.target.files?.[0]
              event.target.value = ""
              if (selected) void csv.readFile(selected)
            }} />
          <Button variant="soft" size="lg" disabled={busy || !validAccount} onClick={() => fileRef.current?.click()}
            className="h-20 min-w-0 flex-col gap-1 rounded-2xl border border-dashed border-[var(--edge-strong)]">
            <FileSpreadsheet size={18} />
            <span className="max-w-full truncate">{file?.name || "选择账单文件"}</span>
            <span className="text-[11px] text-[var(--muted)]">支持 UTF-8 / GBK，选择后上传到账本预检</span>
          </Button>

          {csv.loading && <span role="status">{display ? "正在重新预检，以下为上次结果…" : "正在读取和预检…"}</span>}
          {csv.error && <div role="alert" className="text-[var(--danger)]">
            {csv.error} {file?.text && <Button variant="ghost" size="sm" onClick={() => change({})}>重新预检</Button>}
          </div>}
          {csv.notice && <div role="alert" className="rounded-xl bg-[var(--warn-soft)] p-3 text-[var(--warn)]">{csv.notice}</div>}
          {display && <>
            <CsvPreviewPanel key={file?.id} preview={display} accounts={active} choices={choices} disabled={busy || csv.loading}
              onChange={change} />
            {aiEnabled && <CsvAiCategoryPanel key={`ai-${file?.id}`} preview={display} applied={choices.category_overrides}
              enabled={canSubmit && history === null} onChange={(category_overrides) => change({ category_overrides })} />}
          </>}
          {(csv.warning || (csv.error && display)) && <div className="flex flex-wrap items-center justify-between gap-1">
            <span role="alert" className="text-[var(--warn)]">{csv.warning || "上次结果已失效"}</span>
            <Button variant="ghost" size="sm" onClick={csv.reset}>重置行选择</Button>
          </div>}
          {isSky && <div id={skyWarningId} role="alert" className="rounded-xl bg-[var(--warn-soft)] p-3 leading-relaxed text-[var(--warn)]">
            <strong className="block">重新导入本账本导出的 CSV 可能重复入账。</strong>
            已匹配的本账本流水或同一来源的外部单号会跳过。缺少交易编号和外部单号时，即使同日同额也不会自动查重。完整恢复账本请使用 JSON 备份。
          </div>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--edge)] pt-3">
            <span className="text-xs text-[var(--muted)]">
              {start || end ? `${start || "起"} ~ ${end || "止"}` : month ? `本月 ${month}` : "全部历史"}
            </span>
            <Button variant="secondary" size="md" disabled={busy} loading={exporting} onClick={() => void handleExport()}>
              <Download size={15} /> 导出 sky-ledger.csv
            </Button>
          </div>
          {exportFailure && <div role="alert" className="text-[var(--danger)]">{exportFailure}</div>}
        </div>
      </div>
    </ResponsiveModal>
  )
}
