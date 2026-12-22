import { useState, type ReactNode } from "react"
import { BentoCard, BentoGrid, BentoSkeleton, PageTopBar, WorkspaceSyncNotice } from "@/components/bento"
import { Button, MonthPicker, useDelayedFlag } from "@/components/ui"
import { formatMonthHeading, monthISO, useApp } from "@/core"
import { HubShortcut } from "@/tools/Shortcuts"
import type { PendingPaymentsProps } from "@/features/ledger"
import { WIDGET_TITLES } from "@/features/widgetLayout"
import type { WidgetId, WidgetsBundle } from "@/types/api"
import { getWidgetHref, getWidgetSpan, useWorkspaceBundle } from "./api"
import { Layout } from "./LayoutDrawer"
import { BudgetCard, MonthlyFlowCard, RecentCard, SpendingCard } from "./PrimaryBentoCards"
import { AccountsCard, InventoryAlertsCard, LiabilitiesDueCard, NetWorthCard } from "./SecondaryBentoCards"
import { WorkspaceOverview } from "./WorkspaceOverview"
import { WorkspaceTasks } from "./WorkspaceTasks"

export { Layout }

function renderWidget(id: WidgetId, data: WidgetsBundle): ReactNode {
  switch (id) {
    case "monthly_flow":
      return <MonthlyFlowCard data={data} />
    case "budget":
      return <BudgetCard data={data} />
    case "spending":
      return <SpendingCard data={data} />
    case "recent":
      return <RecentCard data={data} />
    case "net_worth":
      return <NetWorthCard data={data} />
    case "accounts":
      return <AccountsCard data={data} />
    case "inventory_alerts":
      return <InventoryAlertsCard data={data} />
    case "liabilities_due":
      return <LiabilitiesDueCard data={data} />
  }
}

export function Workspace({ payments }: { payments?: PendingPaymentsProps }) {
  const { prefs } = useApp()
  const currentYm = monthISO()
  const [ym, setYm] = useState(currentYm)
  const query = useWorkspaceBundle(ym)
  const { refetch } = query
  const data = query.data?.month === ym ? query.data : undefined
  const isLoading = query.isLoading || query.isPlaceholderData
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

  return (
    <>
      <PageTopBar title={formatMonthHeading(ym)}>
        <MonthPicker value={ym} onChange={setYm} />
        {ym !== currentYm && (
          <Button variant="ghost" size="sm" onClick={() => setYm(currentYm)}>
            回到本月
          </Button>
        )}
        <Layout />
        <HubShortcut />
      </PageTopBar>
      {data && <WorkspaceSyncNotice updatedAt={data.updated_at} />}
      {data && ym === currentYm && <WorkspaceOverview data={data} />}
      <WorkspaceTasks payments={payments} />
      {showSkeleton ? (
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
        <BentoGrid>
          {prefs.bento_widgets.map((id, i, list) => (
            <BentoCard
              key={id}
              title={WIDGET_TITLES[id]}
              href={getWidgetHref(id, ym)}
              span={getWidgetSpan(id, i, list)}
            >
              {renderWidget(id, data)}
            </BentoCard>
          ))}
        </BentoGrid>
      )}
    </>
  )
}
