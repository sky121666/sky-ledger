import { Link } from "react-router-dom"
import { useState, type ReactNode } from "react"
import { BentoCard, BentoGrid, BentoSkeleton, WorkspaceSyncNotice } from "@/components/bento"
import { Button, MonthPicker, SegmentedControl, useDelayedFlag } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import type { PendingPaymentsProps } from "@/features/ledger"
import { WIDGET_TITLES } from "@/features/widgetLayout"
import type { WidgetId, WidgetsBundle } from "@/types/api"
import { getWidgetHref, getWidgetSpan, useWorkspaceBundle } from "./api"
import { Layout } from "./LayoutDrawer"
import { BudgetCard, MonthlyFlowCard, RecentCard, SpendingCard } from "./PrimaryBentoCards"
import { AccountsCard, ReminderCard, NetWorthCard } from "./SecondaryBentoCards"
import { WorkspaceOverview } from "./WorkspaceOverview"
import { WorkspaceQuickBar } from "./WorkspaceQuickBar"
import { WorkspaceTasks } from "./WorkspaceTasks"

export { Layout }

function renderWidget(id: Exclude<WidgetId, "inventory_alerts" | "liabilities_due">, data: WidgetsBundle, switching: boolean, spendingMode: "amount" | "percent"): ReactNode {
  switch (id) {
    case "monthly_flow":
      return <MonthlyFlowCard data={data} />
    case "budget":
      return <BudgetCard data={data} switching={switching} />
    case "spending":
      return <SpendingCard data={data} mode={spendingMode} />
    case "recent":
      return <RecentCard data={data} />
    case "net_worth":
      return <NetWorthCard data={data} />
    case "accounts":
      return <AccountsCard data={data} />
  }
}

export function Workspace({ payments }: { payments?: PendingPaymentsProps }) {
  const { prefs } = useApp()
  const currentYm = monthISO()
  const [ym, setYm] = useState(currentYm)
  const [spendingMode, setSpendingMode] = useState<"amount" | "percent">("amount")
  const query = useWorkspaceBundle(ym)
  const { refetch } = query
  const data = query.data
  const switching = !!data && data.month !== ym
  const transition = `motion-safe:transition-opacity motion-safe:duration-200 ${switching ? "opacity-65" : ""}`
  const isLoading = query.isLoading || query.isPlaceholderData
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  const expiringCount = (data?.alerts?.expired_count ?? 0) + (data?.alerts?.expiring_soon_count ?? 0)
  const dueCount = data?.alerts?.upcoming_bills_count ?? 0
  const pill = "rounded-full bg-[var(--slot)] px-2.5 py-1.5 text-xs font-medium tabular-nums text-[var(--ink-secondary)] no-underline hover:text-[var(--accent-ink)]"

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
            {expiringCount > 0 && <Link className={pill} to="/inventory">临期 {expiringCount}</Link>}
            {dueCount > 0 && <Link className={pill} to="/liabilities">待还 {dueCount}</Link>}
          </div>
        )}
      </div>
      {data && <WorkspaceSyncNotice updatedAt={data.updated_at} />}
      <WorkspaceQuickBar />
      {data && (
        <div className={transition} inert={switching}>
          <WorkspaceOverview data={data} current={data.month === currentYm && ym === currentYm} />
        </div>
      )}
      <WorkspaceTasks payments={payments} month={ym} current={ym === currentYm}
        expiringCount={expiringCount} />
      {!data && isLoading && showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[360px]" />
      ) : !data ? (
        <BentoGrid>
          <BentoCard span={12}>
            <div className="flex flex-col items-center justify-center gap-3 py-10">
              <p className="m-0 text-[13.5px] text-[var(--muted)]">数据加载失败</p>
              <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                重试
              </Button>
            </div>
          </BentoCard>
        </BentoGrid>
      ) : (
        <div className={transition} inert={switching} aria-busy={switching}>
          <BentoGrid>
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
                  action={id === "spending" && (
                    <SegmentedControl
                      value={spendingMode}
                      onChange={setSpendingMode}
                      items={{ amount: "金额", percent: "占比" }}
                      className="p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"
                    />
                  )}
                >
                  {renderWidget(id, data, switching, spendingMode)}
                </BentoCard>
              )
            })}
          </BentoGrid>
        </div>
      )}
    </>
  )
}
