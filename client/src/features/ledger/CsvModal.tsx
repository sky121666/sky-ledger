import { useEffect, useRef, useState } from "react"
import { Download, FileSpreadsheet, Upload } from "lucide-react"
import { Button, Field, ResponsiveModal, Select } from "@/components/ui"
import { notify } from "@/core"
import type { Account } from "@/types/api"
import { exportLedgerCsv, importLedgerCsv } from "./api"

export function CsvModal({
  accounts,
  start,
  end,
  close,
}: {
  accounts: Account[]
  start: string
  end: string
  close: () => void
}) {
  const [accountId, setAccountId] = useState<string>(accounts[0] ? String(accounts[0].id) : "")
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(String(accounts[0].id))
  }, [accountId, accounts])

  const handleExport = async () => {
    setExporting(true)
    try {
      await exportLedgerCsv(start, end)
    } finally {
      setExporting(false)
    }
  }

  const handleImport = async () => {
    if (!file || !accountId) return
    setBusy(true)
    try {
      const res = await importLedgerCsv(Number(accountId), file)
      const label = res.source === "wechat" ? "微信账单" : res.source === "alipay" ? "支付宝账单" : "CSV"
      const dup = res.duplicated ? `（含去重 ${res.duplicated} 笔）` : ""
      const tail = res.errors?.length ? ` · ${res.errors[0]}` : ""
      notify(`${label}导入 ${res.imported} 笔，跳过 ${res.skipped} 笔${dup}${tail}`)
      setFile(null)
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
      <div className="grid gap-5">
        <div className="grid gap-2 rounded-2xl bg-[var(--slot)]/70 p-4">
          <div className="text-[12.5px] font-medium text-[var(--muted)]">
            {start || end ? `范围 ${start || "不限"} ~ ${end || "不限"}` : "全部交易"}
          </div>
          <Button
            variant="secondary"
            size="lg"
            loading={exporting}
            className="w-full"
            onClick={() => void handleExport()}
          >
            <Download size={15} />
            <span>导出 sky-ledger.csv</span>
          </Button>
        </div>

        <div className="grid gap-3 border-t border-[var(--edge)] pt-4">
          <Field label="默认账户">
            <Select
              value={accountId}
              onValueChange={setAccountId}
              placeholder="选择默认账户"
              options={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
            />
          </Field>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
          <Button
            variant="soft"
            size="lg"
            onClick={() => fileRef.current?.click()}
            className="h-20 w-full flex-col gap-1.5 rounded-2xl border border-dashed border-[var(--edge-strong)] bg-[var(--slot)]/50"
          >
            <FileSpreadsheet size={18} className="text-[var(--muted)]" />
            <span className="max-w-full truncate text-[13px] font-medium text-[var(--ink-secondary)]">
              {file ? file.name : "选择微信账单 / 支付宝账单 / sky-ledger.csv"}
            </span>
            <span className="text-[11px] text-[var(--muted)]">自动识别 UTF-8 / GBK 编码并按订单号去重</span>
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={!file || !accountId}
            loading={busy}
            onClick={() => void handleImport()}
            className="w-full"
          >
            <Upload size={15} />
            <span>导入 CSV</span>
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  )
}
