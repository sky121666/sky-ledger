import { Link } from "react-router-dom"
import { useState, type ReactNode } from "react"
import { Landmark, StickyNote, Tags } from "lucide-react"
import { BentoCard, BentoGrid, BentoSkeleton, WorkspaceSyncNotice } from "@/components/bento"
import { Button, EmptyState, ResponsiveModal, MonthPicker, useDelayedFlag } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import type { PendingPaymentsProps } from "@/features/ledger"
import { WidgetLayoutList, WIDGET_TITLES } from "@/features/widgetLayout"
import { isBookMember } from "@/platform/bookSession"
import type { WidgetId, WidgetsBundle } from "@/types/api"
import { getWidgetHref, getWidgetSpan, useWorkspaceBundle } from "./api"
import { Layout } from "./LayoutDrawer"
import { BudgetCard, MonthlyFlowCard, RecentCard, SpendingCard } from "./PrimaryBentoCards"
import { AccountsCard, ReminderCard, NetWorthCard } from "./SecondaryBentoCards"
import { SavingsGoalsCard } from "./SavingsGoalsCard"
import { WorkspaceOverview } from "./WorkspaceOverview"
import { WorkspaceQuickBar } from "./WorkspaceQuickBar"

export { Layout }

function renderWidget(id: Exclude<WidgetId, "inventory_alerts" | "liabilities_due">, data: WidgetsBundle, switching: boolean): ReactNode {
  switch (id) {
    case "monthly_flow":
      return <MonthlyFlowCard data={data} />
    case "budget":
      return <BudgetCard data={data} switching={switching} />
    case "spending":
      return <SpendingCard data={data} />
    case "recent":
      return <RecentCard data={data} />
    case "net_worth":
      return <NetWorthCard data={data} />
    case "savings_goals":
      return <SavingsGoalsCard data={data} />
    case "accounts":
      return <AccountsCard data={data} />
  }
}

export function Workspace(_props: { payments?: PendingPaymentsProps } = {}) {
  const { prefs } = useApp()
  const [layoutOpen, setLayoutOpen] = useState(false)
  const currentYm = monthISO()
  const [ym, setYm] = useState(currentYm)
  const query = useWorkspaceBundle(ym)
  const { refetch } = query
  const data = query.data
  const switching = !!data && data.month !== ym
  const transition = `motion-safe:transition-opacity motion-safe:duration-200 ${switching ? "opacity-65" : ""}`
  const isLoading = query.isLoading || query.isPlaceholderData
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  const expiringCount = (data?.alerts?.expired_count ?? 0) + (data?.alerts?.expiring_soon_count ?? 0)
  const dueCount = data?.alerts?.upcoming_bills_count ?? 0
  const statusPill = "inline-flex items-center gap-1.5 rounded-full border border-[var(--edge)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium tabular-nums text-[var(--ink-secondary)] no-underline transition-colors hover:bg-[var(--slot)]"

  return (
    <>
      <div className="sky-page-bar">
        <div className="flex items-center gap-1">
          <MonthPicker variant="heading" value={ym} onChange={setYm} />
          {ym !== currentYm && (
            <Button variant="ghost" size="sm" onClick={() => setYm(currentYm)}>回到本月</Button>
          )}
        </div>
        {(expiringCount > 0 || dueCount > 0) && (
          <div className="ml-auto flex items-center gap-1.5">
            {expiringCount > 0 && (
              <Link className={statusPill} to="/inventory">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--muted)]" />
                临期 {expiringCount}
              </Link>
            )}
            {dueCount > 0 && (
              <Link className={statusPill} to="/liabilities">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--danger)]" />
                待还 {dueCount}
              </Link>
            )}
          </div>
        )}
      </div>
      {data && <WorkspaceSyncNotice updatedAt={data.updated_at} />}
      <div className={data ? "mb-3 grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-stretch lg:gap-4" : "mb-3"}>
        <div className={data ? "min-w-0 lg:order-2 lg:col-span-5 lg:flex" : "min-w-0"}>
          <WorkspaceQuickBar
            embedded={Boolean(data)}
            footer={Boolean(data) && !isBookMember() ? (
              <div className="hidden lg:grid lg:grid-cols-3 lg:gap-2 lg:border-t lg:border-[var(--edge)]/70 lg:pt-3">
                {[
                  { to: "/tools/bank", label: "导入账单", Icon: Landmark },
                  { to: "/tools/catalog", label: "分类归类", Icon: Tags },
                  { to: "/tools/templates", label: "记账模板", Icon: StickyNote },
                ].map(({ to, label, Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--edge)] bg-[var(--bg)]/55 px-2.5 py-2 text-xs font-medium text-[var(--ink-secondary)] no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)] hover:text-[var(--ink)]"
                  >
                    <Icon size={13.5} strokeWidth={1.75} aria-hidden />
                    <span className="truncate">{label}</span>
                  </Link>
                ))}
              </div>
            ) : undefined}
          />
        </div>
        {data && (
          <div className={`min-w-0 lg:order-1 lg:col-span-7 lg:flex ${transition}`} inert={switching}>
            <WorkspaceOverview data={data} current={data.month === currentYm && ym === currentYm} />
          </div>
        )}
      </div>
      {!data && isLoading && showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[360px]" />
      ) : !data ? (
        <EmptyState kind="failed" title="数据加载失败" action={
          <Button variant="secondary" size="sm" onClick={() => void refetch()}>重试</Button>
        } />
      ) : (
        <div className={transition} inert={switching} aria-busy={switching}>
          <BentoGrid className="mt-3">
            {prefs.bento_widgets.map((id, i, list) => {
              const span = getWidgetSpan(id, i, list)
              if (id === "inventory_alerts" || id === "liabilities_due") {
                return <ReminderCard key={id} id={id} span={span} data={data} />
              }
              return (
                <BentoCard
                  key={id}
                  title={WIDGET_TITLES[id]}
                  href={getWidgetHref(id, data.month)}
                  span={span}
                  className={span === 5 || span === 7 ? "md:max-lg:col-span-6" : undefined}
                >
                  {renderWidget(id, data, switching)}
                </BentoCard>
              )
            })}
          </BentoGrid>
        </div>
      )}
      <div className="flex justify-center py-4">
        <Button variant="ghost" size="sm" className="text-[var(--muted)]" onClick={() => setLayoutOpen(true)}>
          自定义首页模块
        </Button>
      </div>
      {layoutOpen && (
        <ResponsiveModal title="首页布局" onClose={() => setLayoutOpen(false)}>
          <WidgetLayoutList />
        </ResponsiveModal>
      )}
    </>
  )
}
