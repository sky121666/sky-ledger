import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from "react"
import { BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, EmptyState, useDelayedFlag } from "@/components/ui"
import type { Transaction } from "@/types/api"
import { tools, type ToolEntry } from "./catalog"
import type { ToolSlot } from "./modules"

type RepaymentEditor = ComponentType<{ close: () => void; initial: Partial<Transaction> }>

const resolvedCache = new Map<string, ComponentType>()
const lazyCache = new Map<string, ComponentType>()
const inflightLoad = new Map<string, Promise<Awaited<ReturnType<ToolEntry["load"]>>>>()

export function resetToolSlotCache() {
  resolvedCache.clear()
  lazyCache.clear()
  inflightLoad.clear()
}

function loadEntryOnce(entry: ToolEntry) {
  const existing = inflightLoad.get(entry.key)
  if (existing) return existing
  const promise = entry.load().finally(() => { inflightLoad.delete(entry.key) })
  inflightLoad.set(entry.key, promise)
  return promise
}

function cacheKeyOf(entry: ToolEntry, slot: ToolSlot, hasEditor: boolean) {
  return `${entry.key}:${slot}:${hasEditor ? "1" : "0"}`
}

function resolveSlotComponent(
  loaded: Awaited<ReturnType<ToolEntry["load"]>>,
  targetSlot: ToolSlot,
  repaymentEditor?: RepaymentEditor,
): ComponentType {
  if ("requiresRepaymentEditor" in loaded) {
    if (targetSlot !== "Tool") throw Error("功能入口缺失")
    if (!repaymentEditor) throw Error("缺少还款编辑器")
    return function RepaymentToolView() {
      return <loaded.Tool RepaymentEditor={repaymentEditor} />
    }
  }
  const Target = loaded[targetSlot]
  if (!Target) throw Error("功能入口缺失")
  return Target
}

export function prefetchTool(entry: ToolEntry) {
  const key = cacheKeyOf(entry, entry.slot, false)
  if (resolvedCache.has(key) || inflightLoad.has(entry.key)) return
  void loadEntryOnce(entry)
    .then((loaded) => {
      if (!("requiresRepaymentEditor" in loaded)) {
        const Target = loaded[entry.slot]
        if (Target) resolvedCache.set(key, Target)
      }
    })
    .catch(() => {})
}

function getLazySlotView(entry: ToolEntry, targetSlot: ToolSlot, repaymentEditor?: RepaymentEditor) {
  const key = cacheKeyOf(entry, targetSlot, Boolean(repaymentEditor))
  const cached = lazyCache.get(key)
  if (cached) return cached
  const LazyView = lazy<ComponentType>(async () => {
    try {
      const loaded = await loadEntryOnce(entry)
      const Comp = resolveSlotComponent(loaded, targetSlot, repaymentEditor)
      resolvedCache.set(key, Comp)
      return { default: Comp }
    } catch (err) {
      lazyCache.delete(key)
      throw err
    }
  })
  lazyCache.set(key, LazyView)
  return LazyView
}

function ToolLoadingFallback({ label }: { label: string }) {
  const showSkeleton = useDelayedFlag(true, 150, 260)
  return (
    <div role="status" aria-label={`正在加载${label}`} className="min-h-[40vh]">
      {showSkeleton && (
        <div className="tool-view-enter">
          <PageTopBar title={label} />
          <BentoSkeleton compact />
        </div>
      )}
    </div>
  )
}

export function PlanNotice() {
  const plans = tools.find((entry) => entry.feature === "plans")
  return plans ? <ToolSlotView entry={plans} slot="SubscriptionNotice" /> : null
}

type ToolSlotProps = {
  entry: ToolEntry
  slot?: ToolSlot
  repaymentEditor?: RepaymentEditor
}

export function ToolSlotView({ entry, slot, repaymentEditor }: ToolSlotProps) {
  const targetSlot = slot ?? entry.slot
  const [attempt, setAttempt] = useState(0)
  const key = cacheKeyOf(entry, targetSlot, Boolean(repaymentEditor))
  const [cachedKey, setCachedKey] = useState(key)
  const [syncView, setSyncView] = useState<ComponentType | null>(() =>
    resolvedCache.get(key) ?? resolvedCache.get(cacheKeyOf(entry, targetSlot, false)) ?? null,
  )
  if (cachedKey !== key) {
    setCachedKey(key)
    setSyncView(() => resolvedCache.get(key) ?? resolvedCache.get(cacheKeyOf(entry, targetSlot, false)) ?? null)
  }
  const retry = () => {
    resolvedCache.delete(key)
    lazyCache.delete(key)
    setSyncView(null)
    setAttempt((n) => n + 1)
  }
  const page = targetSlot !== "SubscriptionNotice"
  const failure = page ? (
    <EmptyState kind="failed" title="暂时无法打开此功能" description="请重试，或刷新页面后重新打开。"
      action={<Button onClick={retry}>重试</Button>} />
  ) : (
    <Button size="sm" onClick={retry}>重新加载订阅提醒</Button>
  )
  const SyncView = attempt === 0 ? syncView : null
  const LazyView = SyncView ? null : getLazySlotView(entry, targetSlot, repaymentEditor)
  const content = SyncView ? (
    <SyncView />
  ) : (
    <Suspense fallback={page ? <ToolLoadingFallback label={entry.label} /> : null}>
      {LazyView && <LazyView />}
    </Suspense>
  )
  return (
    <ToolBoundary key={attempt} failure={failure}>
      {page ? <div className="tool-view-enter">{content}</div> : content}
    </ToolBoundary>
  )
}

class ToolBoundary extends Component<{ children: ReactNode; failure: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.failure : this.props.children }
}
