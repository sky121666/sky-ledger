import { Suspense, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { Bell, BellRing, CheckCheck, ChevronRight, Send } from "lucide-react"
import { InspectorDrawer } from "@/components/blocks"
import { SyncConflictList } from "@/components/bento"
import { Switch } from "@/components/ui"
import { monthISO, notify, useApp } from "@/core"
import {
  AiInboxPanel,
  AiProactivePanel,
  closeNotificationCenter,
  dispatchHighPriorityNotifications,
  readDesktopNotifyEnabled,
  removeAiInboxItem,
  setNotificationUnreadCount,
  toggleDesktopNotify,
  useAiInbox,
  useNotificationCenterOpen,
  useProactiveDigest,
  type AiQueueItem,
} from "@/features/aiInbox"
import {
  DuplicateSuspectList,
  LazyQuick,
  PendingPaymentList,
  useDuplicateSuspects,
  type PendingPaymentsProps,
} from "@/features/ledger"
import { isBookMember } from "@/platform/bookSession"
import { api } from "@/platform/bridge"
import { useSyncStatus } from "@/platform/syncQueue"
import type { WidgetsBundle } from "@/types/api"

export function NotificationCenterDrawer({ payments }: { payments?: PendingPaymentsProps }) {
  const open = useNotificationCenterOpen()
  const { user, prefs } = useApp()
  const aiEnabled = prefs.ai_enabled !== false
  const ym = monthISO()
  const member = isBookMember()
  const bundle = useQuery<WidgetsBundle>({
    queryKey: [`widgets/bundle?month=${ym}`],
    queryFn: () => api(`widgets/bundle?month=${ym}`),
    staleTime: 60_000,
    retry: false,
    enabled: Boolean(user) && !member,
  }).data
  const expiringHintCount = (bundle?.alerts?.expired_count ?? 0) + (bundle?.alerts?.expiring_soon_count ?? 0)
  const digest = useProactiveDigest({ user, month: ym, enabled: true, expiringHintCount })
  const { items: aiItems, runningCount } = useAiInbox(user)
  const duplicates = useDuplicateSuspects()
  const conflicts = useSyncStatus().items.filter((item) => item.status !== "pending")
  const [reviewing, setReviewing] = useState<AiQueueItem>()
  const [desktopEnabled, setDesktopEnabled] = useState(readDesktopNotifyEnabled)

  const sections = [
    ...(aiEnabled
      ? [{
          key: "ai",
          label: runningCount ? "AI 识别中" : "AI 待确认",
          count: aiItems.length,
          content: <AiInboxPanel user={user} onReview={setReviewing} />,
        }]
      : []),
    {
      key: "digest",
      label: "待核对与提醒",
      count: digest.items.length,
      action: (
        <button
          type="button"
          onClick={() => {
            digest.dismissAll()
            notify("已全部标为已读")
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-chip)] border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <CheckCheck size={13} strokeWidth={1.75} aria-hidden />
          全部已读
        </button>
      ),
      content: <AiProactivePanel digest={digest} month={ym} onNavigate={closeNotificationCenter} />,
    },
    {
      key: "payments",
      label: "支付通知",
      count: payments?.items.length ?? 0,
      content: payments && <PendingPaymentList {...payments} />,
    },
    {
      key: "duplicates",
      label: "疑似重复",
      count: duplicates.length,
      content: <DuplicateSuspectList items={duplicates} />,
    },
    {
      key: "conflicts",
      label: "同步冲突",
      count: conflicts.length,
      content: <SyncConflictList items={conflicts} />,
    },
  ].filter((section) => section.count > 0)

  const total = sections.reduce((sum, section) => sum + section.count, 0)

  useEffect(() => {
    setNotificationUnreadCount(total)
  }, [total])

  useEffect(() => () => {
    setNotificationUnreadCount(0)
  }, [])

  useEffect(() => {
    if (!desktopEnabled || !digest.items.length) return
    dispatchHighPriorityNotifications(digest.scope, digest.items, Boolean(prefs.hide_amounts))
  }, [desktopEnabled, digest.scope, digest.items, prefs.hide_amounts])

  async function handleDesktopToggle(next: boolean) {
    const enabled = await toggleDesktopNotify(next)
    setDesktopEnabled(enabled)
  }

  return (
    <>
      <InspectorDrawer
        open={open}
        title="通知与提醒"
        subtitle={total > 0 ? `${total} 项待处理` : "全部已处理"}
        onClose={closeNotificationCenter}
      >
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--slot)]/55">
            <div className="flex items-center justify-between gap-3 px-3.5 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--accent-soft)] text-[var(--accent-ink)]" aria-hidden="true">
                  <BellRing size={15} strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[var(--ink)]">系统桌面提醒</div>
                  <div className="truncate text-[11.5px] text-[var(--muted)]">预算超支与物品过期时弹出通知</div>
                </div>
              </div>
              <Switch
                aria-label="系统桌面提醒"
                checked={desktopEnabled}
                onCheckedChange={(next) => void handleDesktopToggle(next)}
              />
            </div>
            {!member && (
              <Link
                to="/tools/notifications"
                onClick={closeNotificationCenter}
                className="flex items-center justify-between gap-2 border-t border-[var(--edge)]/70 px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--ink-secondary)] no-underline transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]"
              >
                <span className="inline-flex items-center gap-2">
                  <Send size={14} strokeWidth={1.75} className="text-[var(--muted)]" aria-hidden />
                  <span>推送渠道</span>
                  <span className="text-[11.5px] font-normal text-[var(--muted)]">微信 · 钉钉 · TG · 邮箱 · Server酱</span>
                </span>
                <ChevronRight size={14} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" aria-hidden />
              </Link>
            )}
          </div>

          {sections.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-[var(--radius-card)] border border-dashed border-[var(--edge-strong)] py-12 text-center text-[var(--muted)]">
              <span className="grid size-10 place-items-center rounded-full bg-[var(--slot)] text-[var(--ink-secondary)]" aria-hidden="true">
                <Bell size={18} strokeWidth={1.75} />
              </span>
              <p className="m-0 text-[13px] font-medium text-[var(--ink-secondary)]">暂无待处理通知与提醒</p>
              <p className="m-0 text-[12px] text-[var(--muted)]">账务与物品状态一切正常</p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {sections.map((section) => (
                <section key={section.key} aria-label={section.label} className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <h3 className="m-0 text-[12px] font-semibold text-[var(--ink-secondary)]">{section.label}</h3>
                      <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[var(--accent-soft)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--accent-ink)]">
                        {section.count}
                      </span>
                    </div>
                    {"action" in section && section.action}
                  </div>
                  {section.content}
                </section>
              ))}
            </div>
          )}
        </div>
      </InspectorDrawer>

      {reviewing?.draft && aiItems.includes(reviewing) && (
        <Suspense fallback={null}>
          <LazyQuick
            initial={{
              type: reviewing.draft.type,
              amount_cents: reviewing.draft.amount_cents,
              occurred_on: reviewing.draft.occurred_on,
              remark: reviewing.draft.remark || reviewing.text,
              category_id: reviewing.draft.suggested_category_id,
              account_id: reviewing.draft.suggested_account_id ?? undefined,
              tags: reviewing.draft.suggested_tags,
            }}
            onSaved={() => removeAiInboxItem(user, reviewing.id)}
            close={() => setReviewing(undefined)}
          />
        </Suspense>
      )}
    </>
  )
}
