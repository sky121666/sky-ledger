import { Component, lazy, Suspense, useMemo, useState, type ComponentType, type ReactNode } from "react"
import { BentoSkeleton } from "@/components/bento"
import { Button, EmptyState } from "@/components/ui"
import { Quick } from "@/features/ledger"
import { tools, type ToolEntry } from "./catalog"
import type { ToolModule } from "./modules"

export function PlanNotice() {
  const plans = tools.find((entry) => entry.key === "plans")
  return plans ? <ToolContent entry={plans} slot="SubscriptionNotice" /> : null
}

export function EmbeddedPlanPanel() {
  const plans = tools.find((entry) => entry.key === "plans")
  return plans ? <ToolContent entry={plans} slot="EmbeddedPlans" /> : null
}

export function ToolContent({ entry, slot = "Tool" }: { entry: ToolEntry; slot?: keyof ToolModule }) {
  const [attempt, setAttempt] = useState(0)
  const View = useMemo(() => lazy<ComponentType>(async () => {
    const loaded = await entry.load()
    if (!loaded[slot]) throw Error("功能入口缺失")
    if ("requiresRepaymentEditor" in loaded) {
      return { default: () => <loaded.Tool RepaymentEditor={Quick} /> }
    }
    return { default: loaded[slot] }
  }), [entry, slot, attempt])
  const retry = () => setAttempt((n) => n + 1)
  const page = slot !== "SubscriptionNotice"
  const loading = page && (
    <div role="status" aria-label={`正在加载${entry.label}`}>
      <BentoSkeleton />
    </div>
  )
  const failure = page ? (
    <EmptyState kind="failed" title="暂时无法打开此功能" description="请重试，或刷新页面后重新打开。"
      action={<Button onClick={retry}>重试</Button>} />
  ) : (
    <Button size="sm" onClick={retry}>重新加载订阅提醒</Button>
  )
  return (
    <ToolBoundary key={attempt} failure={failure}>
      <Suspense fallback={loading}><View /></Suspense>
    </ToolBoundary>
  )
}

class ToolBoundary extends Component<{ children: ReactNode; failure: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? this.props.failure : this.props.children
  }
}
