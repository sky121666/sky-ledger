import { useState, type ReactNode } from "react"
import { MoneyText, Pager } from "@/components/bento"
import { Badge, Select } from "@/components/ui"
import { accountKindLabels, txTypeLabels } from "@/core"
import type { Account } from "@/types/api"
import type { CsvPreviewRow, CsvSource } from "@/types/csv"

export const csvSources = { wechat: "微信账单", alipay: "支付宝账单", sky: "标准 CSV" }
const statuses = {
  ready: "将入账", imported: "已导入", duplicate: "跳过 · 疑似重复", existing: "跳过 · 已有订单",
  account_required: "待确认账户", recoverable: "跳过 · 可恢复", skipped: "跳过", invalid: "无效行",
}
const matches = { auto: "自动匹配", default: "兜底账户", manual: "已指定", ambiguous: "匹配有歧义", file: "文件指定", "": "" }

export function CsvAccountSelect({ accounts, value, label, disabled, resetLabel, onChange }: {
  accounts: Account[]
  value?: number
  label: string
  disabled?: boolean
  resetLabel?: string
  onChange: (id: number) => void
}) {
  const options = accounts.map((a) => ({
    value: String(a.id), label: `${a.name} · ${accountKindLabels[a.type] || "账户"} #${a.id}`,
  }))
  if (resetLabel) options.unshift({ value: "0", label: resetLabel })
  return <Select ariaLabel={label} value={value ? String(value) : ""} placeholder="选择入账账户"
    disabled={disabled} onValueChange={(v) => onChange(Number(v))} options={options} className="[&>span]:truncate" />
}

export function CsvRow({ row, source, children }: { row: CsvPreviewRow; source?: CsvSource; children?: ReactNode }) {
  const existing = source === "sky" && row.status === "existing"
  return (
    <article className="grid min-w-0 gap-1.5 border-t border-[var(--edge)] py-2.5 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span>第 {row.line_no} 行 {row.occurred_on}</span>
        <Badge tone={row.status === "account_required" ? "warn" : row.status === "ready" ? "accent" : "neutral"}>
          {existing ? "跳过 · 已有记录" : statuses[row.status]}
        </Badge>
      </div>
      {(row.remark || row.type) && (
        <div className="flex flex-wrap justify-between gap-1 text-[13px] font-medium text-[var(--ink)]">
          <span>{row.remark || "无描述"}</span>
          {row.type && row.amount_cents > 0 && <span>{txTypeLabels[row.type]} <MoneyText value={row.amount_cents} /></span>}
        </div>
      )}
      {row.pay_method && <span>支付方式 · {row.pay_method}</span>}
      {row.account_name && <span>{matches[row.account_match]} · {row.account_name} #{row.account_id} · {row.category_name || "未分类"}</span>}
      {existing && !!row.transaction_id && <span className="font-medium text-[var(--ink)]">已有流水 #{row.transaction_id}</span>}
      {row.reason && <span>{row.reason}</span>}
      {!!row.original_batch_id && <span>原批次 #{row.original_batch_id}</span>}
      {children}
    </article>
  )
}

export function CsvRows<T extends CsvPreviewRow>({ rows, source, renderRow }: {
  rows: T[]
  source: CsvSource
  renderRow: (row: T) => ReactNode
}) {
  const [selected, setSelected] = useState(1)
  const size = 20
  const page = Math.min(selected, Math.max(1, Math.ceil(rows.length / size)))
  return (
    <div className="min-w-0">
      <div key={page} className="max-h-[42vh] overflow-y-auto overscroll-contain pr-1">
        {rows.slice((page - 1) * size, page * size).map((row) => (
          <CsvRow key={row.row_key} row={row} source={source}>{renderRow(row)}</CsvRow>
        ))}
      </div>
      <Pager page={page} total={rows.length} size={size} onChange={setSelected} />
    </div>
  )
}
