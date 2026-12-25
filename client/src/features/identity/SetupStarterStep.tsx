import { useRef, useState, type FormEvent } from "react"
import { client } from "@/core"
import { Button, Field, Input } from "@/components/ui"
import { useLedgerReplacement } from "./useLedgerReplacement"
import type { AccountType } from "@/types/api"
import { readBrandTitle } from "./api"
import { DemoLedger } from "./DemoLedger"
import { clearProgress, continueSetup, readProgress, startSetup } from "./setupProgress"
import { SetupBackupPicker, SetupModeTabs, SetupProgressView, SetupQuickFields, type SetupMode } from "./SetupStarterPanels"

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
  const [mode, setMode] = useState<SetupMode>("quick")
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
    return (
      <SetupProgressView
        progress={progress}
        busy={busy}
        error={error}
        onRetry={() => void submit()}
        onDefer={() => void submit(true)}
        onReview={onReview ?? onSkip}
      />
    )
  }

  return (
    <form className="grid gap-4" onSubmit={handleSubmit}>
      <SetupModeTabs
        mode={mode}
        busy={busy}
        onSelectMode={(next) => { setMode(next); setError("") }}
        onOpenDemo={() => setDemo(true)}
      />

      {mode !== "backup" && (
        <Field label="账本名称">
          <Input maxLength={24} value={brandTitle} onChange={(e) => setBrandTitle(e.target.value)} placeholder="sky账本" />
        </Field>
      )}

      {mode === "quick" && (
        <SetupQuickFields
          accName={accName}
          accType={accType}
          balanceRaw={balanceRaw}
          budgetRaw={budgetRaw}
          onAccNameChange={setAccName}
          onAccTypeChange={setAccType}
          onBalanceChange={setBalanceRaw}
          onBudgetChange={setBudgetRaw}
        />
      )}

      {demo && <DemoLedger onClose={() => setDemo(false)} />}

      {mode === "backup" && (
        <SetupBackupPicker
          picker={picker}
          backupFile={backupFile}
          busy={busy}
          onSelectFile={(file) => { setBackupFile(file); setError("") }}
        />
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
