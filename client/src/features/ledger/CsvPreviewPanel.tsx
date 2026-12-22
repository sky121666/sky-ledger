import { useState } from "react"
import { MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import type { Account } from "@/types/api"
import type { CsvChoices, CsvImportResult } from "@/types/csv"
import { CsvAccountSelect, CsvRows, csvSources } from "./CsvRow"

function toggle(list: string[], key: string) {
  return list.includes(key) ? list.filter((value) => value !== key) : [...list, key]
}

export function CsvSummary({ preview }: { preview: CsvImportResult }) {
  return (
    <div className="grid gap-2 text-xs">
      <div role="status" className="flex flex-wrap items-center gap-2 font-semibold">
        <Badge tone="neutral">{csvSources[preview.source || "sky"]}</Badge>
        <span>预计入账 {preview.ready_count ?? 0} 笔</span>
        <span>跳过 {preview.skipped} 笔</span>
        {!!preview.unresolved_count && <span className="text-[var(--warn)]">待确认账户 {preview.unresolved_count} 笔</span>}
      </div>
      {preview.account_breakdown?.map((item) => (
        <div className="grid gap-1 rounded-xl bg-[var(--slot)] p-2.5" key={item.account_id}>
          <div className="flex flex-wrap justify-between gap-1 font-medium">
            <span className="[overflow-wrap:anywhere]">{item.account_name} #{item.account_id} · {item.count} 笔</span>
            <span>合计 <MoneyText value={item.amount_cents} /></span>
          </div>
          <div className="flex flex-wrap gap-x-3 text-[var(--muted)]">
            <span>收入 <MoneyText value={item.income_cents} /></span>
            <span>支出 <MoneyText value={item.expense_cents} /></span>
            {item.amount_cents > item.income_cents + item.expense_cents &&
              <span>转账 <MoneyText value={item.amount_cents - item.income_cents - item.expense_cents} /></span>}
          </div>
        </div>
      ))}
    </div>
  )
}

export function CsvPreviewPanel({ preview, accounts, choices, disabled, onChange }: {
  preview: CsvImportResult
  accounts: Account[]
  choices: CsvChoices
  disabled: boolean
  onChange: (patch: Partial<CsvChoices>) => void
}) {
  const [filter, setFilter] = useState("all")
  const [editing, setEditing] = useState("")
  const rows = preview.preview_rows ?? []
  const isSky = preview.source === "sky"
  const conflicts = new Map((preview.conflicts ?? []).map((item) => [item.row_key, item]))
  const keptKeys = new Set(choices.force_row_keys)
  const restoreKeys = new Set(choices.restore_row_keys)
  // Keeping an expense can remove its refund's conflict. Keep stale selections
  // visible in this filter until the user clears them and reviews the new result.
  const duplicates = rows.filter((row) => row.status === "duplicate" || conflicts.has(row.row_key) || (isSky && keptKeys.has(row.row_key)))
  const existing = isSky ? rows.filter((row) => row.status === "existing") : []
  const invalid = isSky ? rows.filter((row) => row.status === "invalid") : []
  const all = { id: "all", label: `全部 ${rows.length}`, rows }
  const review = { id: "duplicates", label: `疑似重复 ${duplicates.length}`, rows: duplicates }
  const tabs = isSky ? [
    all,
    { id: "ready", label: `将入账 ${preview.ready_count}`, rows: rows.filter((row) => row.status === "ready") },
    { id: "existing", label: `已有记录 ${existing.length}`, rows: existing },
    review,
    { id: "invalid", label: `无效行 ${invalid.length}`, rows: invalid },
  ].filter((tab) => tab.rows.length > 0) : [
    all,
    { id: "accounts", label: `待选账户 ${preview.unresolved_count}`, rows: rows.filter((row) => row.status === "account_required") },
    review,
    { id: "restore", label: "恢复记录", rows: rows.filter((row) => row.status === "recoverable" || restoreKeys.has(row.row_key)) },
  ]
  const selected = tabs.find((tab) => tab.id === filter) ?? all
  return (
    <section className="grid min-w-0 gap-2 rounded-2xl border border-[var(--edge)] p-3">
      <CsvSummary preview={preview} />
      {existing.length > 0 && existing.length === rows.length &&
        <span className="text-xs text-[var(--muted)]">全部记录均已存在，无需再次导入。</span>}
      {(!isSky || existing.length + duplicates.length + invalid.length > 0) && <div className="flex flex-wrap gap-1">
        {tabs.map(({ id, label }) => (
          <Button size="sm" key={id} aria-pressed={selected.id === id} variant={selected.id === id ? "accent" : "ghost"}
            onClick={() => setFilter(id)}>{label}</Button>
        ))}
      </div>}
      {conflicts.size > 0 && <p className="m-0 text-xs leading-relaxed text-[var(--muted)]">
        {isSky ? "疑似重复默认跳过。确认是另一笔流水时可保留导入，请重新核对将入账的流水和关联退款。"
          : "匹配分按同日、同额、同账户等规则计算，分数越高越相似。保留一笔后，其他行会重新匹配。"}
      </p>}
      {!selected.rows.length && <span className="text-xs text-[var(--muted)]">此处没有记录</span>}
      <CsvRows key={selected.id} source={preview.source} rows={selected.rows} renderRow={(row) => {
        const key = row.row_key
        const conflict = conflicts.get(key)
        const kept = keptKeys.has(key)
        const restore = restoreKeys.has(key)
        const manual = Object.hasOwn(choices.account_overrides, key)
        const showAccount = manual || row.status === "account_required" || editing === key
        const canAssign = !isSky && ["ready", "account_required", "duplicate"].includes(row.status)
        const canKeep = kept || (row.status === "duplicate" && (!isSky || !!conflict))
        return <>
          {conflict && <div className="rounded-lg bg-[var(--slot)] p-2">
            {(!isSky || !row.reason.includes(conflict.reason)) && <div className="font-medium text-[var(--ink)]">
              {!isSky && `匹配分 ${conflict.score} · `}{conflict.reason}
            </div>}
            已有流水 #{conflict.existing_id} · {conflict.existing_remark || "无备注"} · {conflict.existing_account_name}
          </div>}
          {isSky && kept && !conflict && !disabled && <span className="text-[var(--warn)]">
            这行已不在疑似重复项中，请取消保留后重新核对。
          </span>}
          {(canAssign || manual) && showAccount && <CsvAccountSelect
            label={`第 ${row.line_no} 行入账账户`} accounts={accounts} disabled={disabled}
            value={manual ? choices.account_overrides[key] : row.account_id} resetLabel={manual ? "取消指定，重新匹配" : undefined}
            onChange={(id) => {
              const overrides = { ...choices.account_overrides, [key]: id }
              if (!id) delete overrides[key]
              setEditing("")
              onChange({ account_overrides: overrides })
            }}
          />}
          <div className="flex flex-wrap gap-2">
            {canAssign && !showAccount && <Button variant="soft" size="sm" disabled={disabled}
              aria-label={`更改第 ${row.line_no} 行账户`} onClick={() => setEditing(key)}>更改账户</Button>}
            {canKeep && <Button variant={kept ? "soft" : "accent"} size="sm"
              disabled={disabled} aria-pressed={kept} aria-label={`${kept ? "取消保留" : "保留"}第 ${row.line_no} 行`}
              onClick={() => onChange({ force_row_keys: toggle(choices.force_row_keys, key) })}>
              {kept ? "取消保留" : "保留导入"}
            </Button>}
            {(row.status === "recoverable" || restore) && <Button variant={restore ? "soft" : "accent"} size="sm"
              disabled={disabled} aria-pressed={restore} aria-label={`${restore ? "取消恢复" : "恢复"}第 ${row.line_no} 行`}
              onClick={() => onChange({ restore_row_keys: toggle(choices.restore_row_keys, key) })}>
              {restore ? "取消恢复" : "恢复导入"}
            </Button>}
          </div>
        </>
      }} />
    </section>
  )
}
