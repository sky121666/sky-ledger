import { ArrowRight, Bell } from "lucide-react"
import { todayISO, useApp } from "@/core"
import { openNotificationCenter, useAiInbox, useProactiveDigest } from "@/features/aiInbox"
import { Card } from "@/components/ui"
import { useDuplicateSuspects, type PendingPaymentsProps } from "@/features/ledger"
import { useSyncStatus } from "@/platform/syncQueue"

export function WorkspaceTasks({ payments, month, current, expiringCount, embedded = false }: {
  payments?: PendingPaymentsProps
  month?: string
  current?: boolean
  expiringCount?: number
  embedded?: boolean
}) {
  const { user, prefs } = useApp()
  const aiEnabled = prefs.ai_enabled !== false
  const ym = month || todayISO().slice(0, 7)
  const digest = useProactiveDigest({ user, month: ym, enabled: Boolean(current), expiringHintCount: expiringCount })
  const { items } = useAiInbox(user)
  const duplicates = useDuplicateSuspects()
  const conflicts = useSyncStatus().items.filter((item) => item.status !== "pending")

  const total = (aiEnabled ? items.length : 0)
    + digest.items.length
    + (payments?.items.length ?? 0)
    + duplicates.length
    + conflicts.length

  if (!total) return null

  const trigger = (
    <button
      type="button"
      onClick={openNotificationCenter}
      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-slot)] px-1.5 py-1 text-[13px] font-medium text-[var(--ink)] transition-colors hover:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] max-md:min-h-10"
    >
      <span className="inline-flex items-center gap-2">
        <Bell size={14} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" aria-hidden />
        <span className="tabular-nums">待处理提醒 {total} 项</span>
      </span>
      <ArrowRight size={14} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" aria-hidden />
    </button>
  )

  if (embedded) {
    return (
      <section
        aria-label="待处理"
        className="flex min-w-0 flex-col lg:mt-auto lg:border-t lg:border-[var(--edge)] lg:pt-2 max-lg:rounded-[var(--radius-card)] max-lg:border max-lg:border-[var(--edge)] max-lg:bg-[var(--card)] max-lg:px-3 max-lg:py-1.5 max-lg:shadow-[var(--shadow-card)]"
      >
        {trigger}
      </section>
    )
  }

  return (
    <Card aria-label="待处理" className="mt-3 rounded-[var(--radius-card)] px-3 py-2 max-md:px-3 max-md:py-2">
      {trigger}
    </Card>
  )
}
