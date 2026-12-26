import { Suspense, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { Bell, BellRing, CheckCheck, Send } from "lucide-react"
import { InspectorDrawer } from "@/components/blocks"
import { SyncConflictList } from "@/components/bento"
import { Button, Switch, buttonVariants } from "@/components/ui"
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
import { cn } from "@/lib/utils"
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
        subtitle={total > 0 ? `当前有 ${total} 项待处理` : "全部提醒均已处理"}
        onClose={closeNotificationCenter}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={digest.items.length === 0}
              onClick={() => {
                digest.dismissAll()
                notify("已全部标为已读")
              }}
              className="gap-1.5"
            >
              <CheckCheck size={14} strokeWidth={1.75} />
              全部已读
            </Button>
            {!member && (
              <Link
                to="/tools/notifications"
                onClick={closeNotificationCenter}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "gap-1.5 no-underline")}
              >
                <Send size={14} strokeWidth={1.75} />
                推送渠道
              </Link>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/45 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <BellRing size={16} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" />
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--ink)]">系统桌面提醒</div>
                <div className="text-xs text-[var(--muted)]">预算超支与物品过期时弹出系统通知</div>
              </div>
            </div>
            <Switch
              aria-label="系统桌面提醒"
              checked={desktopEnabled}
              onCheckedChange={(next) => void handleDesktopToggle(next)}
            />
          </div>

          {sections.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-[var(--muted)]">
              <Bell size={22} strokeWidth={1.75} />
              <p className="m-0 text-sm">暂无待处理通知与提醒</p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {sections.map((section) => (
                <section key={section.key} aria-label={section.label} className="min-w-0">
                  <div className="mb-1.5 flex items-center gap-2">
                    <h3 className="m-0 text-xs font-semibold text-[var(--ink-secondary)]">{section.label}</h3>
                    <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[var(--slot)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--ink-secondary)]">
                      {section.count}
                    </span>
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
