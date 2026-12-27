import { useState, type ReactNode } from "react"
import { Play, Trash2 } from "lucide-react"
import { EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, EmptyState, Switch, useConfirm } from "@/components/ui"
import { txTypeLabels } from "@/core"
import type { RecurringItem } from "@/types/api"
import { applyLibraryItem, deleteLibraryItem, useLedgerRefs, useLibraryItems } from "./api"
import { Quick } from "./QuickEntryModal"
import { pauseRecurring, scheduleRecurring } from "./recurringResume"
import { RecurringResumeModal } from "./RecurringResumeModal"

const freqLabel: Record<string, string> = {
  monthly: "每月",
  weekly: "每周",
  daily: "每日",
}

export function LibraryManager({ mode, creating, setCreating, renderFrame }: {
  mode: "templates" | "recurring"
  creating: boolean
  setCreating: (value: boolean) => void
  renderFrame?: (content: ReactNode) => ReactNode
}) {
  const isTemplate = mode === "templates"
  const list = useLibraryItems(mode)
  const { accounts, expenseCats, incomeCats } = useLedgerRefs()
  const confirm = useConfirm()
  const [applyingId, setApplyingId] = useState<number | null>(null)
  const [toggling, setToggling] = useState(false)
  const [resumingId, setResumingId] = useState<number | null>(null)

  const accountById = new Map(accounts.map((a) => [a.id, a.name]))
  const categoryById = new Map([...expenseCats, ...incomeCats].map((c) => [c.id, c]))

  const resume = resumingId !== null && (
    <RecurringResumeModal id={resumingId} accounts={accountById} close={() => setResumingId(null)} />
  )
  if (resume && renderFrame) return resume

  const handleToggle = async (rule: RecurringItem, enabled: boolean) => {
    if (enabled && rule.auto_enabled === false) return setResumingId(rule.id)
    setToggling(true)
    try {
      if (enabled) await scheduleRecurring(rule.id)
      else await pauseRecurring(rule.id)
    } finally {
      setToggling(false)
    }
  }

  const handleApply = async (id: number) => {
    setApplyingId(id)
    try {
      await applyLibraryItem(mode, id)
    } finally {
      setApplyingId((cur) => (cur === id ? null : cur))
    }
  }

  const handleDelete = async (id: number, name: string) => {
    const ok = await confirm({
      title: `删除${isTemplate ? "模板" : "周期记账"}「${name}」？`,
      confirmLabel: "删除",
      destructive: true,
    })
    if (ok) await deleteLibraryItem(mode, id)
  }

  const content = list.length === 0 ? (
    <EmptyState
      kind="first-use"
      size="card"
      title={isTemplate ? "暂无模板" : "暂无周期规则"}
      action={
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          立即新建
        </Button>
      }
    />
  ) : (
    <div className="flex flex-col">
      {list.map((item) => {
        const recurring = !isTemplate ? (item as RecurringItem) : undefined
        const next = recurring?.next_run_on?.trim()
        const paused = recurring?.auto_enabled === false
        const scheduleTip = paused ? "自动已暂停" : next ? `下次自动 ${next}` : "未设置执行日，开启后从下期开始"
        const isTransfer = item.type === "transfer"
        const isIncome = item.type === "income"
        const cat = item.category_id ? categoryById.get(item.category_id) : undefined
        const acctName = accountById.get(item.account_id)
        const toName = item.to_account_id ? accountById.get(item.to_account_id) : undefined
        const sub = isTransfer
          ? toName && acctName ? `转账 · ${acctName} → ${toName}` : "转账"
          : [txTypeLabels[item.type], acctName].filter(Boolean).join(" · ")
        const signedAmount = isTransfer ? item.amount_cents : isIncome ? item.amount_cents : item.amount_cents > 0 ? -item.amount_cents : item.amount_cents
        const amountColor = isTransfer
          ? "text-[var(--ink)]"
          : isIncome
            ? (item.amount_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]")
            : (item.amount_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
        return (
          <div key={item.id} className="grid gap-2 border-b border-[var(--edge)] py-3 last:border-b-0">
            <div className="flex items-start gap-3">
              <EntityIcon name={cat?.icon || (isTransfer ? "transfer" : "tag")} color={cat?.color} size="sm" />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-medium">
                  <span>{item.name}</span>
                  {recurring && <Badge tone="neutral">{freqLabel[recurring.frequency || "monthly"]}</Badge>}
                </div>
                <div className="mt-0.5 text-xs text-[var(--muted)]">{sub}</div>
                {recurring && <div className="mt-1 text-xs tabular-nums text-[var(--ink-secondary)]">{scheduleTip}</div>}
              </div>
              {recurring && (
                <Switch
                  aria-label={`自动执行${item.name}`}
                  checked={!paused && !!next}
                  disabled={toggling || applyingId === item.id}
                  onCheckedChange={(checked) => void handleToggle(recurring, checked)}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <MoneyText
                value={signedAmount}
                signed={isIncome && item.amount_cents > 0}
                className={`mr-auto text-[13.5px] ${amountColor}`}
              />
              <Button variant="accent" size="sm" loading={applyingId === item.id} onClick={() => void handleApply(item.id)}>
                <Play size={12} />
                <span>记一笔</span>
              </Button>
              <Button variant="icon" size="icon-sm" aria-label="删除" onClick={() => void handleDelete(item.id, item.name)}>
                <Trash2 size={15} />
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
  return <>
    {renderFrame ? renderFrame(content) : content}
    {resume}
    {creating && <Quick mode={mode} close={() => setCreating(false)} />}
  </>
}
