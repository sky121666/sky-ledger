import type { RefObject } from "react"
import { Sparkles, Upload, Wallet } from "lucide-react"
import { formatMoney } from "@/core"
import { Badge, Button, Field, Input, Select } from "@/components/ui"
import type { AccountType } from "@/types/api"
import type { SetupProgress } from "./setupProgress"

export type SetupMode = "quick" | "backup"

const ACCOUNT_TYPES: Array<{ value: AccountType; label: string }> = [
  { value: "bank", label: "储蓄卡" },
  { value: "cash", label: "现金" },
  { value: "wallet", label: "电子钱包" },
  { value: "credit", label: "信用卡" },
  { value: "investment", label: "投资账户" },
]

export function SetupProgressView({
  progress,
  busy,
  error,
  onRetry,
  onDefer,
  onReview,
}: {
  progress: SetupProgress
  busy: boolean
  error: string
  onRetry: () => void
  onDefer: () => void
  onReview: () => void
}) {
  const { stage, account, budget, title } = progress
  const uncertain = stage === "account"
  const retry = { account: "重试建账", title: "重试改名", budget: "重试预算" }[stage]
  return (
    <div className="grid gap-3 text-[13px]">
      <div className="grid gap-1.5 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5" role="status">
        <strong className="break-all">{uncertain ? `等待确认账户「${account.name}」` : `已创建账户「${account.name}」`}</strong>
        <span>初始余额 {formatMoney(account.initial_balance_cents)}</span>
        {stage === "title" && <span>待确认账本名称「{title}」</span>}
        {budget.limit_cents > 0 && <span>待确认 {budget.month} 预算 {formatMoney(budget.limit_cents)}</span>}
        {!busy && <span className="text-[var(--muted)]">可安全重试，不会重复创建账户。</span>}
      </div>
      {error && <div role="alert" className="text-[var(--danger)]">{error}</div>}
      <div className="flex flex-wrap justify-between gap-2">
        {uncertain ? (
          <Button variant="ghost" disabled={busy} onClick={onReview}>先核对账户</Button>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={onDefer}>
            {stage === "title" ? "稍后改名" : "预算稍后设置"}
          </Button>
        )}
        <Button variant="primary" loading={busy} onClick={onRetry}>{retry}</Button>
      </div>
    </div>
  )
}

export function SetupModeTabs({
  mode,
  busy,
  onSelectMode,
  onOpenDemo,
}: {
  mode: SetupMode
  busy: boolean
  onSelectMode: (mode: SetupMode) => void
  onOpenDemo: () => void
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {[
        { id: "quick" as const, label: "快速起步", Icon: Wallet },
        { id: "demo" as const, label: "示例账本", Icon: Sparkles },
        { id: "backup" as const, label: "导入备份", Icon: Upload },
      ].map(({ id, label, Icon }) => {
        const active = mode === id
        return (
          <button
            key={id}
            type="button"
            disabled={busy}
            aria-pressed={id === "demo" ? undefined : active}
            aria-haspopup={id === "demo" ? "dialog" : undefined}
            onClick={() => (id === "demo" ? onOpenDemo() : onSelectMode(id))}
            className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-[12.5px] font-medium transition-colors ${
              active
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                : "border-[var(--edge)] bg-[var(--slot)]/60 text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function SetupQuickFields({
  accName,
  accType,
  balanceRaw,
  budgetRaw,
  onAccNameChange,
  onAccTypeChange,
  onBalanceChange,
  onBudgetChange,
}: {
  accName: string
  accType: AccountType
  balanceRaw: string
  budgetRaw: string
  onAccNameChange: (v: string) => void
  onAccTypeChange: (v: AccountType) => void
  onBalanceChange: (v: string) => void
  onBudgetChange: (v: string) => void
}) {
  return (
    <div className="grid gap-3 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5">
      <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]">
        <Badge tone="accent">推荐</Badge>
        <span>创建首个账户</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
        <Field label="账户名称">
          <Input value={accName} onChange={(e) => onAccNameChange(e.target.value)} placeholder="例如：招行储蓄卡" required />
        </Field>
        <Field label="账户类型">
          <Select ariaLabel="账户类型" value={accType} onValueChange={(v) => onAccTypeChange(v as AccountType)} options={ACCOUNT_TYPES} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
        <Field label="初始余额（元）">
          <Input inputMode="decimal" value={balanceRaw} onChange={(e) => onBalanceChange(e.target.value)} placeholder="0.00" />
        </Field>
        <Field label="本月预算（可选）">
          <Input inputMode="decimal" value={budgetRaw} onChange={(e) => onBudgetChange(e.target.value)} placeholder="如：3000" />
        </Field>
      </div>
      <span className="text-xs text-[var(--muted)]">预算可留空，稍后在预算页设置。</span>
    </div>
  )
}

export function SetupBackupPicker({
  picker,
  backupFile,
  busy,
  onSelectFile,
}: {
  picker: RefObject<HTMLInputElement | null>
  backupFile: File | null
  busy: boolean
  onSelectFile: (file: File | null) => void
}) {
  return (
    <div className="grid gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5">
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        aria-label="选择备份文件"
        onChange={(e) => onSelectFile(e.currentTarget.files?.[0] ?? null)}
      />
      <Button type="button" disabled={busy} variant="soft" onClick={() => picker.current?.click()}>
        <Upload size={14} />
        {backupFile ? backupFile.name : "选择 sky-ledger.json"}
      </Button>
      <p className="m-0 text-[11.5px] text-[var(--muted)]">将替换全部账务和导入批次。如有待同步记录，可先跳过，在工作台处理后再到设置中恢复。</p>
    </div>
  )
}
