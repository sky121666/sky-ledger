import { useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, Card, CardTitle, useConfirm } from "@/components/ui"
import { formatMoney, invalidateDomainQueries, useApp } from "@/core"
import type { Account } from "@/types/api"
import { commit, release, type Choices, type LineAccounts, type Plan, type Report } from "./api"
import { ReviewRows } from "./ReviewRows"

type Props = {
  accounts?: Account[]
  report: Report
  plan?: Plan
  onBack: () => void
  onSaved: (report: Report) => void
}

function initial(report: Report): Choices {
  return Object.fromEntries(report.lines.map((line) => [line.line_no,
    report.id ? (line.action === "link" ? line.transaction_id ?? "ignore" : line.action ?? "ignore") : (line.recommended_id || "ignore")]))
}

function initialAccounts(report: Report): LineAccounts {
  const map: LineAccounts = {}
  for (const line of report.lines) {
    const target = report.id ? line.account_id : line.suggested_account_id
    if (target) map[line.line_no] = target
  }
  return map
}

export function BankReview({ accounts, report, plan, onBack, onSaved }: Props) {
  const confirm = useConfirm()
  const hidden = useApp().prefs.hide_amounts
  const [choices, setChoices] = useState<Choices>(() => initial(report))
  const [lineAccounts, setLineAccounts] = useState<LineAccounts>(() => initialAccounts(report))
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const toCreate = report.lines.filter((ln) => choices[ln.line_no] === "create")
  const links = report.lines.filter((ln) => typeof choices[ln.line_no] === "number").length
  const skipped = report.lines.length - links - toCreate.length
  const estimate = toCreate
    .filter((ln) => (lineAccounts[ln.line_no] ?? report.account_id) === report.account_id)
    .reduce((sum, ln) => sum + BigInt(ln.amount_cents) *
      ((ln.type === "expense") !== report.is_debt ? -1n : 1n), BigInt(report.before_cents))
  const balance = report.id ? report.ledger_cents : Number(estimate)
  const difference = report.closing_cents - balance
  const valid = Number.isSafeInteger(balance) && Number.isSafeInteger(difference)

  async function submit() {
    if (!plan || busy || stale || !valid) return
    const accepted = await confirm({
      title: `确认${report.account_name}的对账结果？`,
      description: `将补录 ${toCreate.length} 笔，关联 ${links} 笔，忽略 ${skipped} 笔。${hidden ? "" : "剩余差额 " + formatMoney(difference) + "。"}不会自动调平余额。`,
      confirmLabel: "确认并保存",
    })
    if (!accepted) return
    setBusy(true)
    setError("")
    try {
      onSaved(await commit(plan, choices, lineAccounts))
      void invalidateDomainQueries("bank")
    } catch (e) {
      setError((e as Error).message + "。请返回重新核对，网络异常时请先查看对账记录。")
      setStale(true)
    } finally {
      setBusy(false)
    }
  }

  async function unlink(id: number) {
    if (busy || !await confirm({ title: `解除与流水 #${id} 的关联？`,
      description: "保留这份对账记录和原流水。解除后可重新对账、修改或删除流水，余额不会变化。",
      confirmLabel: "解除关联", destructive: true })) return
    setBusy(true)
    setError("")
    try {
      onSaved(await release(report.id, id))
      void invalidateDomainQueries("bank")
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <Card className="gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle className="break-all">{report.account_name} · {report.id ? `对账记录 #${report.id}` : "核对账单"}</CardTitle>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>{report.id ? "全部记录" : "返回调整"}</Button>
    </div>
    <p className="text-[var(--muted)]">{report.start_on} 至 {report.end_on} · {report.format} · 期间外 {report.outside_count} 行未计入
      {!!report.id && ` · ${new Date(report.created_at).toLocaleString()} 确认`}</p>
    <div className="grid gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-4 sm:grid-cols-2 lg:grid-cols-4">
      {[
        [report.is_debt ? "银行期末欠款" : "银行期末余额", report.closing_cents],
        ["原账面期末", report.before_cents],
        [report.id ? "确认后账面" : "预计补录后", balance],
        ["银行 − 账面", difference],
      ].map(([label, amount]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-1 break-all sm:grid">
        <span className="text-xs text-[var(--muted)]">{label}</span>
        <MoneyText value={Number(amount)} className="text-[16px]" />
      </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>补录 {toCreate.length} 笔 · 关联 {links} 笔 · 忽略 {skipped} 笔</strong>
      {plan && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="soft" disabled={busy} onClick={() => { setChoices(initial(report)); setLineAccounts(initialAccounts(report)) }}>重置选择</Button>
        <Button size="sm" variant="accent" disabled={busy || !report.lines.some((ln) => ln.status === "missing")}
          onClick={() => setChoices((prev) => {
            const next = { ...prev }
            for (const ln of report.lines) if (ln.status === "missing" && prev[ln.line_no] === "ignore") next[ln.line_no] = "create"
            return next
          })}>选中漏记项补录</Button>
      </div>}
    </div>
    {plan && <p className="text-xs leading-relaxed text-[var(--muted)]">已勾选推荐关联，其他行默认忽略。补录会新增普通收支，转账、信用卡还款请先记为转账再关联。差额仅作提示，预览 15 分钟内有效。</p>}
    <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <ReviewRows report={report} accounts={accounts} choices={choices} lineAccounts={lineAccounts}
        onChange={(no, value) => setChoices({ ...choices, [no]: value })}
        onAccountChange={(no, accountId) => setLineAccounts({ ...lineAccounts, [no]: accountId })}
        onRelease={unlink} />
    </fieldset>
    {!valid && <span role="alert">金额超出安全范围，请减少补录项</span>}
    {error && <span role="alert" className="text-[var(--danger)]">{error}</span>}
    {plan && <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
      <span>剩余差额 <MoneyText value={difference} /></span>
      <Button variant="primary" loading={busy} disabled={stale || !valid} onClick={() => void submit()}>确认对账 · 补录 {toCreate.length} 笔</Button>
    </div>}
  </Card>
}
