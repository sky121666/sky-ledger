import { useId, useState } from "react"
import { ChevronDown } from "lucide-react"
import { SyncConflictList } from "@/components/bento"
import { Button, Card } from "@/components/ui"
import { DuplicateSuspectList, PendingPaymentList, useDuplicateSuspects, type PendingPaymentsProps } from "@/features/ledger"
import { useSyncStatus } from "@/platform/syncQueue"

export function WorkspaceTasks({ payments }: { payments?: PendingPaymentsProps }) {
  const duplicates = useDuplicateSuspects()
  const conflicts = useSyncStatus().items.filter((item) => item.status !== "pending")
  const [expanded, setExpanded] = useState<string>()
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const id = useId()
  const groups = [
    { key: "payments", label: "支付通知", count: payments?.items.length ?? 0, content: payments && <PendingPaymentList {...payments} /> },
    { key: "duplicates", label: "疑似重复", count: duplicates.length, content: <DuplicateSuspectList items={duplicates} /> },
    { key: "conflicts", label: "同步冲突", count: conflicts.length, content: <SyncConflictList items={conflicts} /> },
  ].filter((group) => group.count > 0)
  const total = groups.reduce((sum, group) => sum + group.count, 0)
  if (expanded && !groups.some((group) => group.key === expanded)) setExpanded(undefined)
  if (!total) return null
  function toggle(key: string) {
    // 首次展开才挂载列表，收起后保留正在处理中的操作状态。
    if (!opened[key]) setOpened({ ...opened, [key]: true })
    setExpanded(expanded === key ? undefined : key)
  }

  return (
    <Card aria-label="待处理" className="mt-3 rounded-[var(--radius-card)] px-3 py-2.5 max-md:px-3 max-md:py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="m-0 px-1 text-[14px] font-semibold text-[var(--ink)]" aria-live="polite">待处理 {total} 项</h2>
        <div className="flex flex-wrap gap-1">
          {groups.map(({ key, label, count }) => (
            <Button
              key={key}
              variant={expanded === key ? "accent" : "ghost"}
              size="sm"
              className="gap-1 px-2 tabular-nums max-md:h-10"
              aria-expanded={expanded === key}
              aria-controls={`${id}-${key}`}
              onClick={() => toggle(key)}
            >
              {label} {count}
              <ChevronDown size={13} className={expanded === key ? "rotate-180" : undefined} />
            </Button>
          ))}
        </div>
      </div>
      {groups.map(({ key, content }) => (
        <div key={key} id={`${id}-${key}`} className="collapse-grid" data-open={expanded === key} inert={expanded !== key} aria-hidden={expanded !== key}>
          <div className="collapse-grid-inner">{opened[key] && <div className="pt-2">{content}</div>}</div>
        </div>
      ))}
    </Card>
  )
}
