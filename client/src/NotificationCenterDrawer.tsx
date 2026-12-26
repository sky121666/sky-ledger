import { Suspense, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ArrowUpRight, Bell, BellRing, CheckCheck } from "lucide-react"
import { Capacitor } from "@capacitor/core"
import { InspectorDrawer } from "@/components/blocks"
import { SyncConflictList } from "@/components/bento"
import { Switch, useIsMobile } from "@/components/ui"
import { monthISO, notify, useApp } from "@/core"
import {
  AiInboxPanel,
  AiProactivePanel,
  closeNotificationCenter,
  dispatchHighPriorityNotifications,
  isDesktopNotifySupported,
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

function isMobileWebViewRuntime(): boolean {
  if (Capacitor.isNativePlatform?.()) return true
  if (typeof window === "undefined") return false
  const mygoPlatform = (window as { mygo?: { platform?: string } }).mygo?.platform
  if (mygoPlatform === "ios" || mygoPlatform === "android") return true
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches)
}

export function NotificationCenterDrawer({ payments }: { payments?: PendingPaymentsProps }) {
  const open = useNotificationCenterOpen()
  const isMobile = useIsMobile()
  const showDesktopNotify = isDesktopNotifySupported() && !isMobile && !isMobileWebViewRuntime()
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
      label: "提醒",
      count: digest.items.length,
      action: (
        <button
          type="button"
          onClick={() => {
            digest.dismissAll()
            notify("已全部标为已读")
          }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-chip)] border-0 bg-transparent px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
        onClose={closeNotificationCenter}
      >
        <div className="flex flex-col gap-4">
          {(showDesktopNotify || !member) && (
            <div className="flex items-center justify-between gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/50 px-3 py-2">
              {showDesktopNotify && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--ink)]">
                  <BellRing size={14} strokeWidth={1.75} className="text-[var(--muted)]" aria-hidden />
                  <span>桌面提醒</span>
                  <Switch
                    aria-label="系统桌面提醒"
                    checked={desktopEnabled}
                    onCheckedChange={(next) => void handleDesktopToggle(next)}
                  />
                </label>
              )}
              {!member && (
                <Link
                  to="/tools/notifications"
                  onClick={closeNotificationCenter}
                  className="ml-auto inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--muted)] no-underline transition-colors hover:text-[var(--ink)]"
                >
                  推送渠道
                  <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden />
                </Link>
              )}
            </div>
          )}

          {sections.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-[var(--muted)]">
              <Bell size={20} strokeWidth={1.75} aria-hidden />
              <p className="m-0 text-[13px]">暂无待处理通知与提醒</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {sections.map((section) => (
                <section key={section.key} aria-label={section.label} className="min-w-0">
                  <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-1.5">
                      <h3 className="m-0 text-[12px] font-semibold text-[var(--muted)]">{section.label}</h3>
                      <span className="text-[11.5px] font-medium tabular-nums text-[var(--muted)]">{section.count}</span>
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
