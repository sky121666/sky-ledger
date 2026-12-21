import { useEffect, useRef, useState } from "react"
import { Download, FileSpreadsheet, Upload } from "lucide-react"
import { Button, Field, ResponsiveModal, Select, Switch } from "@/components/ui"
import { notify } from "@/core"
import type { Account, CsvImportResult } from "@/types/api"
import { decodeCsvBytes, exportLedgerCsv, importLedgerCsv, previewLedgerCsv } from "./api"
import { CsvAiCategoryPanel } from "./CsvAiCategoryPanel"
import { CsvPreviewPanel } from "./CsvPreviewPanel"
import { useCsvAiCategoryAssist } from "./useCsvAiCategoryAssist"

export function CsvModal({
  accounts,
  month,
  start,
  end,
  close,
}: {
  accounts: Account[]
  month?: string
  start: string
  end: string
  close: () => void
}) {
  const [accountId, setAccountId] = useState<string>(accounts[0] ? String(accounts[0].id) : "")
  const [autoMatch, setAutoMatch] = useState(true)
  const [skipManualDup, setSkipManualDup] = useState(true)
  const [fileName, setFileName] = useState("")
  const [csvText, setCsvText] = useState("")
  const [preview, setPreview] = useState<CsvImportResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState("")
  const [forceRowKeys, setForceRowKeys] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const ai = useCsvAiCategoryAssist(preview)

  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(String(accounts[0].id))
  }, [accountId, accounts])

  useEffect(() => {
    if (!csvText || !accountId) {
      setPreview(null)
      setPreviewError("")
      setForceRowKeys([])
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    setPreviewError("")
    setForceRowKeys([])
    void previewLedgerCsv(Number(accountId), csvText, {
      autoMatchAccount: autoMatch,
      skipManualDuplicates: skipManualDup,
    })
      .then((res) => {
        if (!cancelled) setPreview(res)
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null)
          setPreviewError(err instanceof Error ? err.message : "预检失败")
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [csvText, accountId, autoMatch, skipManualDup])

  const handleFileChange = async (file?: File | null) => {
    if (!file) {
      setFileName("")
      setCsvText("")
      return
    }
    setFileName(file.name)
    setCsvText(decodeCsvBytes(await file.arrayBuffer()))
  }

  const handleToggleForce = (rowKey: string) => {
    setForceRowKeys((prev) => (prev.includes(rowKey) ? prev.filter((k) => k !== rowKey) : [...prev, rowKey]))
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      await exportLedgerCsv(start, end, month)
    } finally {
      setExporting(false)
    }
  }

  const effectiveImportCount = preview ? (preview.ready_count ?? 0) + forceRowKeys.length : 0

  const handleImport = async () => {
    if (!csvText || !accountId || !preview) return
    setBusy(true)
    try {
      const res = await importLedgerCsv(Number(accountId), csvText, {
        autoMatchAccount: autoMatch,
        skipManualDuplicates: skipManualDup,
        forceRowKeys,
        categoryOverrides: ai.overrides,
      })
      const label = res.source === "wechat" ? "微信账单" : res.source === "alipay" ? "支付宝账单" : "CSV"
      const parts: string[] = []
      if (res.matched_accounts) parts.push(`分流 ${res.matched_accounts} 笔`)
      if (res.duplicated) parts.push(`跳过重复 ${res.duplicated} 笔`)
      if (Object.keys(ai.overrides).length) parts.push(`应用分类 ${Object.keys(ai.overrides).length} 笔`)
      const extra = parts.length ? `（${parts.join("，")}）` : ""
      const tail = res.errors?.length ? ` · ${res.errors[0]}` : ""
      notify(`${label}已导入 ${res.imported} 笔，跳过 ${res.skipped} 笔${extra}${tail}`)
      setFileName("")
      setCsvText("")
      setPreview(null)
      setForceRowKeys([])
      if (fileRef.current) fileRef.current.value = ""
      close()
    } catch (err) {
      notify(err instanceof Error ? err.message : "导入失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <ResponsiveModal title="导入与导出" onClose={close}>
      <div className="grid gap-4">
        <div className="grid gap-2 rounded-2xl bg-[var(--slot)]/70 p-3.5">
          <div className="text-[12.5px] font-medium text-[var(--muted)]">
            {start || end ? `${start || "起"} ~ ${end || "止"}` : month ? `本月 ${month}` : "全部历史"}
          </div>
          <Button variant="secondary" size="md" loading={exporting} className="w-full" onClick={() => void handleExport()}>
            <Download size={15} />
            <span>导出 sky-ledger.csv</span>
          </Button>
        </div>

        <div className="grid gap-3 border-t border-[var(--edge)] pt-3.5">
          <Field label="默认兜底账户（未匹配到银行卡时使用）">
            <Select
              value={accountId}
              onValueChange={setAccountId}
              placeholder="选择默认兜底账户"
              options={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
            />
          </Field>
          <p className="-mt-1.5 m-0 text-[11.5px] text-[var(--muted)]">
            账户名或备注填写 4 位卡尾号（如 1234）可 100% 精准匹配银行卡
          </p>
          <div className="grid gap-2">
            <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
              <span>按支付方式自动分流至对应银行卡 / 零钱</span>
              <Switch checked={autoMatch} onCheckedChange={setAutoMatch} />
            </label>
            <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
              <span>预检疑似重复的手动记账并默认跳过</span>
              <Switch checked={skipManualDup} onCheckedChange={setSkipManualDup} />
            </label>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files?.[0])}
          />
          <Button
            variant="soft"
            size="lg"
            onClick={() => fileRef.current?.click()}
            className="h-20 w-full flex-col gap-1.5 rounded-2xl border border-dashed border-[var(--edge-strong)] bg-[var(--slot)]/50"
          >
            <FileSpreadsheet size={18} className="text-[var(--muted)]" />
            <span className="max-w-full truncate text-[13px] font-medium text-[var(--ink-secondary)]">
              {fileName || "选择微信账单 / 支付宝账单 / sky-ledger.csv"}
            </span>
            <span className="text-[11px] text-[var(--muted)]">自动识别 UTF-8 / GBK，选完立即预检不落库</span>
          </Button>
          <CsvPreviewPanel
            loading={previewLoading}
            error={previewError}
            preview={preview}
            forceRowKeys={forceRowKeys}
            onToggleForce={handleToggleForce}
          />
          <CsvAiCategoryPanel
            unknownCount={ai.unknownCount}
            loading={ai.loading}
            suggestions={ai.suggestions}
            appliedCount={Object.keys(ai.overrides).length}
            message={ai.message}
            onRun={() => void ai.run()}
            onApply={ai.apply}
          />
          <Button
            variant="primary"
            size="lg"
            disabled={!preview || previewLoading || effectiveImportCount === 0}
            loading={busy}
            onClick={() => void handleImport()}
            className="w-full"
          >
            <Upload size={15} />
            <span>{preview ? `确认导入 (${effectiveImportCount} 笔)` : "导入 CSV"}</span>
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  )
}
