import { useSearchParams } from "react-router-dom"
import { PageTopBar } from "@/components/bento"
import { Goals } from "./Goals"
import { Rollover } from "./Rollover"
import { SubscriptionNotice } from "./SubscriptionNotice"
import { Subscriptions } from "./Subscriptions"

export function GoalsTool() {
  return <Goals notice={<SubscriptionNotice />} />
}

export function SubscriptionsTool() {
  return <Subscriptions />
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
