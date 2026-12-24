import { useSearchParams } from "react-router-dom"
import { PageTopBar } from "@/components/bento"
import { Goals } from "./Goals"
import { Rollover } from "./Rollover"
import { SubscriptionNotice } from "./SubscriptionNotice"
import { Subscriptions } from "./Subscriptions"

export function GoalsTool() {
  return (
    <>
      <PageTopBar title="储蓄目标" />
      <SubscriptionNotice />
      <Goals />
    </>
  )
}

export function SubscriptionsTool() {
  return (
    <>
      <PageTopBar title="订阅管理" />
      <Subscriptions />
    </>
  )
}

export function RolloverTool() {
  const [params] = useSearchParams()
  const month = params.get("month")
  return (
    <>
      <PageTopBar title="预算结转" />
      <SubscriptionNotice />
      <Rollover key={month} month={month} />
    </>
  )
}
