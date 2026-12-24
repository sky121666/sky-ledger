import { Goals } from "./Goals"
import { SubscriptionNotice } from "./SubscriptionNotice"
import { Subscriptions } from "./Subscriptions"

export function GoalsTool() {
  return <Goals notice={<SubscriptionNotice />} />
}

export function SubscriptionsTool() {
  return <Subscriptions />
}
