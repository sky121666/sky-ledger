import { useLocation, useSearchParams } from "react-router-dom"
import { PageTopBar } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { Goals } from "./Goals"
import { Rollover } from "./Rollover"
import { SubscriptionNotice } from "./SubscriptionNotice"
import { Subscriptions } from "./Subscriptions"

const tabs = { rollover: "预算结转", goals: "储蓄目标", subscriptions: "订阅管理" }

export function PlansPage() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const tab = params.get("tab") ?? (params.has("month") ? "rollover" : "goals")
  const active = tab === "goals" || tab === "subscriptions" ? tab : "rollover"
  return (
    <>
      <PageTopBar title="预算与储蓄计划">
        <SegmentedControl<keyof typeof tabs> items={tabs} value={active} onChange={(next) => {
          const query = new URLSearchParams(params)
          query.set("tab", next)
          setParams(query, { replace: true, state })
        }} />
      </PageTopBar>
      {active !== "subscriptions" && <SubscriptionNotice />}
      {active === "rollover" && <Rollover month={params.get("month")} />}
      {active === "goals" && <Goals />}
      {active === "subscriptions" && <Subscriptions />}
    </>
  )
}

export function EmbeddedPlans() {
  const [params] = useSearchParams()
  const tab = params.get("tab")
  if (tab === "rollover") return <Rollover key={params.get("month")} month={params.get("month")} />
  if (tab === "subscriptions") return <Subscriptions />
  return <Goals />
}
