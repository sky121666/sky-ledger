import { todayISO, useApp } from "@/core"
import { AiProactivePanel, useProactiveDigest, AiInboxPanel, removeAiInboxItem, useAiInbox, type AiQueueItem } from "@/features/aiInbox"
import { Suspense, useId, useState } from "react"
import { ChevronDown } from "lucide-react"
import { SyncConflictList } from "@/components/bento"
import { Button, Card } from "@/components/ui"
import { LazyQuick, DuplicateSuspectList, PendingPaymentList, useDuplicateSuspects, type PendingPaymentsProps } from "@/features/ledger"
import { useSyncStatus } from "@/platform/syncQueue"

export function WorkspaceTasks({ payments, month, current, expiringCount }: {
  payments?: PendingPaymentsProps; month?: string; current?: boolean; expiringCount?: number
}) {
  const { user, prefs } = useApp()
  const aiEnabled = prefs.ai_enabled !== false
  const ym = month || todayISO().slice(0, 7)
  const digest = useProactiveDigest({ user, month: ym, enabled: Boolean(current), expiringHintCount: expiringCount })
  const { items, runningCount } = useAiInbox(user)
  const [reviewing, setReviewing] = useState<AiQueueItem>()
  const [lastId, setLastId] = useState<string>()
  const duplicates = useDuplicateSuspects()
  const conflicts = useSyncStatus().items.filter((item) => item.status !== "pending")
  const [expanded, setExpanded] = useState<string>()
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const id = useId()
  if (lastId !== items[0]?.id) {
    setLastId(items[0]?.id)
    if (!expanded && items.length) {
      setOpened({ ...opened, ai: true })
      setExpanded("ai")
    }
  }
  const groups = [
    ...(aiEnabled ? [
      { key: "ai", label: runningCount ? "AI 识别中" : "AI 待确认", count: items.length, content: <AiInboxPanel user={user} onReview={setReviewing} /> },
    ] : []),
    { key: "digest", label: "待整理", count: digest.items.length, content: <AiProactivePanel digest={digest} month={ym} /> },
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

  const single = groups.length === 1 ? groups[0] : undefined
  return (
    <Card aria-label="待处理" className="mt-3 rounded-[var(--radius-card)] px-3 py-2.5 max-md:px-3 max-md:py-2.5">
      {single ? (
        <Button
          variant={expanded === single.key ? "accent" : "ghost"}
          size="sm"
          className="flex w-full items-center justify-between gap-2 px-1 text-[13.5px] font-medium text-[var(--ink)] max-md:h-10"
          aria-label={`${single.label} ${single.count}`}
          aria-expanded={expanded === single.key}
          aria-controls={`${id}-${single.key}`}
          onClick={() => toggle(single.key)}
        >
          <span>{single.label}</span>
          <span className="inline-flex items-center gap-1 text-[12.5px] font-normal text-[var(--muted)] tabular-nums">
            {single.count} 项
            <ChevronDown size={13} className={expanded === single.key ? "rotate-180" : undefined} />
          </span>
        </Button>
      ) : (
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
      )}
      {groups.map(({ key, content }) => (
        <div key={key} id={`${id}-${key}`} className="collapse-grid" data-open={expanded === key} inert={expanded !== key} aria-hidden={expanded !== key}>
          <div className="collapse-grid-inner">{opened[key] && <div className="pt-2">{content}</div>}</div>
        </div>
      ))}
      {reviewing?.draft && items.includes(reviewing) && (
        <Suspense fallback={null}>
          <LazyQuick initial={{
            type: reviewing.draft.type, amount_cents: reviewing.draft.amount_cents, occurred_on: reviewing.draft.occurred_on,
            remark: reviewing.draft.remark || reviewing.text, category_id: reviewing.draft.suggested_category_id,
            account_id: reviewing.draft.suggested_account_id ?? undefined, tags: reviewing.draft.suggested_tags,
          }} onSaved={() => removeAiInboxItem(user, reviewing.id)} close={() => setReviewing(undefined)} />
        </Suspense>
      )}
    </Card>
  )
}
