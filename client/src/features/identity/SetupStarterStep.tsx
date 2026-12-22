import { useRef, useState, type FormEvent } from "react"
import { Sparkles, Upload, Wallet } from "lucide-react"
import { client, formatMoney } from "@/core"
import { Badge, Button, Field, Input, Select } from "@/components/ui"
import { useLedgerReplacement } from "./useLedgerReplacement"
import type { AccountType } from "@/types/api"
import { readBrandTitle } from "./api"
import { DemoLedger } from "./DemoLedger"
import { clearProgress, continueSetup, readProgress, startSetup } from "./setupProgress"

type Mode = "quick" | "backup"

const ACCOUNT_TYPES: Array<{ value: AccountType; label: string }> = [
  { value: "bank", label: "储蓄卡" },
  { value: "cash", label: "现金" },
  { value: "wallet", label: "电子钱包" },
  { value: "credit", label: "信用卡" },
  { value: "investment", label: "投资账户" },
]

export function SetupStarterStep({
  onComplete,
  onSkip,
  onReview,
}: {
  onComplete: (summary: string[], needsAccount?: boolean) => void
  onSkip: () => void
  onReview?: () => void
}) {
  const replaceLedger = useLedgerReplacement(true)
  const [demo, setDemo] = useState(false)
  const [progress, setProgress] = useState(readProgress)
  const submitting = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<Mode>("quick")
  const [brandTitle, setBrandTitle] = useState(() => readBrandTitle())
  const [accName, setAccName] = useState("常用储蓄卡")
  const [accType, setAccType] = useState<AccountType>("bank")
  const [balanceRaw, setBalanceRaw] = useState("0")
  const [budgetRaw, setBudgetRaw] = useState("")
  const [backupFile, setBackupFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(defer = false) {
    if (submitting.current) return
    submitting.current = true
    setError("")
    setBusy(true)
    try {
      let summary: string[]
      let needsAccount = false
      if (mode === "backup") {
        if (!backupFile) throw Error("请先选择 .json 备份文件")
        const result = await replaceLedger({ action: "restore", file: backupFile })
        if (!result) return
        needsAccount = result.needsAccount
        summary = ["已从备份文件完整恢复账务数据"]
        if (result.warning) summary.push(result.warning)
      } else {
        const title = brandTitle.trim()
        const attempt = progress ?? startSetup(accName, accType, balanceRaw, budgetRaw, title === readBrandTitle() ? "" : title)
        summary = await continueSetup(attempt, setProgress, defer)
      }
      await client.invalidateQueries({ refetchType: "none" })
      onComplete(summary, needsAccount)
      clearProgress()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    void submit()
  }

  if (progress) {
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
            <Button variant="ghost" disabled={busy} onClick={onReview ?? onSkip}>先核对账户</Button>
          ) : (
            <Button variant="ghost" disabled={busy} onClick={() => void submit(true)}>
              {stage === "title" ? "稍后改名" : "预算稍后设置"}
            </Button>
          )}
          <Button variant="primary" loading={busy} onClick={() => void submit()}>{retry}</Button>
        </div>
      </div>
    )
  }

  return (
    <form className="grid gap-4" onSubmit={handleSubmit}>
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
              onClick={() => {
                if (id === "demo") return setDemo(true)
                setMode(id)
                setError("")
              }}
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

      {mode !== "backup" && (
        <Field label="账本名称">
          <Input maxLength={24} value={brandTitle} onChange={(e) => setBrandTitle(e.target.value)} placeholder="sky账本" />
        </Field>
      )}

      {mode === "quick" && (
        <div className="grid gap-3 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]">
            <Badge tone="accent">推荐</Badge>
            <span>创建首个账户</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <Field label="账户名称">
              <Input value={accName} onChange={(e) => setAccName(e.target.value)} placeholder="例如：招行储蓄卡" required />
            </Field>
            <Field label="账户类型">
              <Select ariaLabel="账户类型" value={accType} onValueChange={(v) => setAccType(v as AccountType)} options={ACCOUNT_TYPES} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <Field label="初始余额（元）">
              <Input inputMode="decimal" value={balanceRaw} onChange={(e) => setBalanceRaw(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="本月预算（可选）">
              <Input inputMode="decimal" value={budgetRaw} onChange={(e) => setBudgetRaw(e.target.value)} placeholder="如：3000" />
            </Field>
          </div>
          <span className="text-xs text-[var(--muted)]">预算可留空，稍后在预算页设置。</span>
        </div>
      )}

      {demo && <DemoLedger onClose={() => setDemo(false)} />}

      {mode === "backup" && (
        <div className="grid gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5">
          <input
            ref={picker}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            aria-label="选择备份文件"
            onChange={(e) => { setBackupFile(e.currentTarget.files?.[0] ?? null); setError("") }}
          />
          <Button type="button" disabled={busy} variant="soft" onClick={() => picker.current?.click()}>
            <Upload size={14} />
            {backupFile ? backupFile.name : "选择 sky-ledger.json"}
          </Button>
          <p className="m-0 text-[11.5px] text-[var(--muted)]">将替换全部账务和导入批次。如有待同步记录，可先跳过，在工作台处理后再到设置中恢复。</p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>
          先跳过
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {mode === "backup" ? "恢复并继续" : "保存并继续"}
        </Button>
      </div>
    </form>
  )
}
