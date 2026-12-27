import { lazy, Suspense, useState } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { BentoCard, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, SegmentedControl } from "@/components/ui"
import { LibraryManager } from "./LibraryManager"
import { RecurringSummaryBar } from "./RecurringSummaryBar"

const LazySubscriptions = lazy(() => import("@/features/plans").then((m) => ({ default: m.SubscriptionsTool })))
const RECURRING_TABS = { recurring: "周期记账", subscriptions: "订阅管理" } as const
type RecurringTab = keyof typeof RECURRING_TABS

export function TemplatesTool() {
  const [creating, setCreating] = useState(false)
  return <>
    <PageTopBar title="记账模板">
      <Button variant="primary" onClick={() => setCreating(true)}>
        <Plus size={16} />新建模板
      </Button>
    </PageTopBar>
    <BentoCard>
      <LibraryManager mode="templates" creating={creating} setCreating={setCreating} />
    </BentoCard>
  </>
}

export function RecurringTool() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const [creating, setCreating] = useState(false)
  const tab: RecurringTab = params.get("tab") === "subscriptions" ? "subscriptions" : "recurring"
  function setTab(nextTab: RecurringTab) {
    setCreating(false)
    const next = new URLSearchParams(params)
    if (nextTab === "subscriptions") next.set("tab", "subscriptions")
    else next.delete("tab")
    setParams(next, { replace: true, state })
  }
  const tabs = (
    <div className="mb-4">
      <SegmentedControl value={tab} onChange={setTab} items={RECURRING_TABS} />
    </div>
  )
  if (tab === "subscriptions") {
    return (
      <Suspense fallback={<BentoSkeleton compact />}>
        <LazySubscriptions title="周期与订阅" tabs={tabs} />
      </Suspense>
    )
  }
  return <>
    <PageTopBar title="周期与订阅">
      <Button variant="primary" onClick={() => setCreating(true)}>
        <Plus size={16} />新建周期
      </Button>
    </PageTopBar>
    {tabs}
    <RecurringSummaryBar />
    <BentoCard>
      <LibraryManager mode="recurring" creating={creating} setCreating={setCreating} />
    </BentoCard>
  </>
}
