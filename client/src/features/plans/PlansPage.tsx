import type { ReactNode } from "react"
import { Goals } from "./Goals"
import { SubscriptionNotice } from "./SubscriptionNotice"
import { Subscriptions } from "./Subscriptions"

export function GoalsTool() {
  return <Goals notice={<SubscriptionNotice />} />
}

export function SubscriptionsTool(props: { title?: string; tabs?: ReactNode } = {}) {
  return <Subscriptions {...props} />
}
