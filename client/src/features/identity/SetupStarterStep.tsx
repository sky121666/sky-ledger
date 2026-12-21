import { useRef, useState, type FormEvent } from "react"
import { Database, Sparkles, Upload, Wallet } from "lucide-react"
import { client, evalMoneyCents, monthISO, run } from "@/core"
import { Badge, Button, Field, Input, Select } from "@/components/ui"
import { api } from "@/platform/bridge"
import type { AccountType, Preferences } from "@/types/api"
import { readBrandTitle } from "./api"

type Mode = "quick" | "demo" | "backup"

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
}: {
  onComplete: (summary: string[]) => void
  onSkip: () => void
}) {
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

  async function saveBrandIfChanged() {
    const trimmed = brandTitle.trim()
    if (!trimmed || trimmed === readBrandTitle()) return false
    const prefs = (await api("auth/preferences")) as Preferences
    await api("auth/preferences", "PUT", { ...prefs, brand_title: trimmed })
    return true
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError("")
    setBusy(true)
    try {
      const summary: string[] = []
      if (mode === "backup") {
        if (!backupFile) throw Error("请先选择 .json 备份文件")
        const parsed = JSON.parse(await backupFile.text())
        if (parsed?.format !== "sky-ledger-v2" || parsed.schema_version !== 1) throw Error("无效的备份格式或版本")
        await api("backup/restore", "POST", backupFile)
        summary.push("已从备份文件完整恢复账务数据")
      } else if (mode === "demo") {
        const res = (await api("backup/seed-demo", "POST", {})) as { months: number; transactions: number }
        summary.push(`已填充 ${res.months} 个月 · ${res.transactions} 笔演示交易`)
        if (await saveBrandIfChanged()) summary.push(`账本名称：${brandTitle.trim()}`)
      } else {
        const name = accName.trim()
        if (!name) throw Error("请输入账户名称")
        const initialCents = evalMoneyCents(balanceRaw || "0")
        if ((accType === "credit" || accType === "loan") && initialCents < 0) {
          throw Error("负债账户初始欠款不能为负数")
        }
        const limitCents = budgetRaw.trim() ? evalMoneyCents(budgetRaw.trim()) : 0
        if (limitCents < 0) throw Error("月度预算不能为负数")
        await api("accounts", "POST", { name, type: accType, icon: accType === "cash" ? "banknote" : "landmark", initial_balance_cents: initialCents })
        summary.push(`已创建账户「${name}」`)
        if (limitCents > 0) {
          await api("budgets/monthly", "PUT", { month: monthISO(), limit_cents: limitCents })
          summary.push(`已设置本月预算 ¥${(limitCents / 100).toFixed(2)}`)
        }
        if (await saveBrandIfChanged()) summary.push(`账本名称：${brandTitle.trim()}`)
      }
      await client.invalidateQueries()
      onComplete(summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={(e) => void handleSubmit(e)}>
      <div className="grid grid-cols-3 gap-2">
        {[
          { id: "quick" as const, label: "快速起步", Icon: Wallet },
          { id: "demo" as const, label: "演示数据", Icon: Sparkles },
          { id: "backup" as const, label: "导入备份", Icon: Upload },
        ].map(({ id, label, Icon }) => {
          const active = mode === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => { setMode(id); setError("") }}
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
        </div>
      )}

      {mode === "demo" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 p-3.5 text-[12.5px] text-[var(--muted)]">
          <Database size={16} className="mt-0.5 shrink-0 text-[var(--accent-ink)]" />
          <span>将生成近 12 个月的平账流水、预算、分期与药箱演示数据，后续可在设置页一键清空。</span>
        </div>
      )}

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
          <Button type="button" variant="soft" onClick={() => picker.current?.click()}>
            <Upload size={14} />
            {backupFile ? backupFile.name : "选择 sky-ledger.json"}
          </Button>
          <p className="m-0 text-[11.5px] text-[var(--muted)]">将恢复全部账务、图片及脱敏通知通道结构。</p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(async () => onSkip())}>
          先跳过
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {mode === "backup" ? "恢复并继续" : mode === "demo" ? "填充并继续" : "保存并继续"}
        </Button>
      </div>
    </form>
  )
}
