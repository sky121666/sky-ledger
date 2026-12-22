import { useState } from "react"
import { Play, Plus, Trash2 } from "lucide-react"
import { CleanRow, EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, EmptyState, ResponsiveModal, Switch, useConfirm } from "@/components/ui"
import { txTypeLabels } from "@/core"
import type { RecurringItem } from "@/types/api"
import { applyLibraryItem, deleteLibraryItem, useLedgerRefs, useLibraryItems } from "./api"
import { Quick } from "./QuickEntryModal"
import { pauseRecurring } from "./recurringResume"
import { RecurringResumeModal } from "./RecurringResumeModal"

const freqLabel: Record<string, string> = {
  monthly: "每月",
  weekly: "每周",
  daily: "每日",
}

export function TemplatesModal({
  mode,
  close,
}: {
  mode: "templates" | "recurring"
  close: () => void
}) {
  const isTemplate = mode === "templates"
  const list = useLibraryItems(mode)
  const { accounts, expenseCats, incomeCats } = useLedgerRefs()
  const confirm = useConfirm()
  const [creating, setCreating] = useState(false)
  const [applyingId, setApplyingId] = useState<number | null>(null)
  const [pausingId, setPausingId] = useState<number | null>(null)
  const [resumingId, setResumingId] = useState<number | null>(null)

  const accountById = new Map(accounts.map((a) => [a.id, a.name]))
  const categoryById = new Map([...expenseCats, ...incomeCats].map((c) => [c.id, c]))

  if (resumingId !== null) {
    return <RecurringResumeModal id={resumingId} accounts={accountById} close={() => setResumingId(null)} />
  }

  const handleToggle = async (id: number, enabled: boolean) => {
    if (enabled) return setResumingId(id)
    setPausingId(id)
    try {
      await pauseRecurring(id)
    } finally {
      setPausingId(null)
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

  return (
    <>
      <ResponsiveModal title={isTemplate ? "记账模板" : "周期记账"} onClose={close}>
        <div className="mb-3 flex justify-end">
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus size={14} />
            <span>新建</span>
          </Button>
        </div>
        {list.length === 0 ? (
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
              const freq = recurring ? freqLabel[recurring.frequency] : ""
              const autoEnabled = recurring ? recurring.auto_enabled !== false : false
              const scheduleTip = recurring
                ? autoEnabled && recurring.next_run_on
                  ? `下次自动 ${recurring.next_run_on}`
                  : "自动已暂停"
                : ""
              const isTransfer = item.type === "transfer"
              const isIncome = item.type === "income"
              const cat = item.category_id ? categoryById.get(item.category_id) : undefined
              const acctName = accountById.get(item.account_id)
              const toName = item.to_account_id ? accountById.get(item.to_account_id) : undefined
              const sub = isTransfer
                ? [toName && acctName ? `转账 · ${acctName} → ${toName}` : "转账", scheduleTip].filter(Boolean).join(" · ")
                : [txTypeLabels[item.type], acctName, scheduleTip].filter(Boolean).join(" · ")
              const signedAmount = isTransfer ? item.amount_cents : isIncome ? item.amount_cents : -item.amount_cents
              return (
                <CleanRow
                  key={item.id}
                  icon={<EntityIcon name={cat?.icon || (isTransfer ? "transfer" : "tag")} size="sm" />}
                  title={
                    <span className="flex items-center gap-2">
                      <span className="truncate">{item.name}</span>
                      {freq && <Badge tone="neutral">{freq}</Badge>}
                    </span>
                  }
                  sub={sub}
                >
                  {recurring && (
                    <Switch
                      aria-label={`自动执行${item.name}`}
                      checked={autoEnabled}
                      disabled={pausingId !== null || applyingId === item.id}
                      onCheckedChange={(checked) => void handleToggle(recurring.id, checked)}
                    />
                  )}
                  <MoneyText
                    value={signedAmount}
                    signed={!isTransfer}
                    className={isIncome ? "text-[13.5px] text-[var(--income)]" : "text-[13.5px] text-[var(--ink)]"}
                  />
                  <Button
                    variant="accent"
                    size="sm"
                    loading={applyingId === item.id}
                    onClick={() => void handleApply(item.id)}
                  >
                    <Play size={12} />
                    <span>记一笔</span>
                  </Button>
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label="删除"
                    onClick={() => void handleDelete(item.id, item.name)}
                  >
                    <Trash2 size={15} />
                  </Button>
                </CleanRow>
              )
            })}
          </div>
        )}
      </ResponsiveModal>
      {creating && <Quick mode={mode} close={() => setCreating(false)} />}
    </>
  )
}
