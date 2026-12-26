import { useEffect, useMemo, useRef, useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, EmptyState, RowSkeletonList, useDelayedFlag } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import type { Transaction } from "@/types/api"
import type { LedgerFilters } from "./api"
import { LedgerRow } from "./LedgerRow"
import { groupTransactionsByDate } from "./LedgerSummaryStrip"

export function LedgerDayList({
  items, isError, onRetry, disabled, isLoading, isFetching, filters, updateFilters, resetFilters,
  selectedIds, selectionMode, onToggle, onEdit,
}: {
  isError?: boolean
  onRetry?: () => void
  disabled?: boolean
  items?: Transaction[]
  isLoading: boolean
  isFetching: boolean
  filters: LedgerFilters
  updateFilters: (patch: Partial<LedgerFilters>) => void
  resetFilters: () => void
  selectedIds: number[]
  selectionMode: boolean
  onToggle: (item: Transaction) => void
  onEdit: (item: Transaction) => void
}) {
  const { quick } = useApp()
  const groups = useMemo(() => groupTransactionsByDate(items ?? []), [items])
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollDate, setScrollDate] = useState("")
  useEffect(() => {
    if (groups.length < 2 || typeof window === "undefined") {
      setScrollDate("")
      return
    }
    let timer = 0
    const onScroll = () => {
      if (window.scrollY < 110) {
        setScrollDate("")
        return
      }
      const root = listRef.current
      if (!root) return
      const sections = root.querySelectorAll<HTMLElement>("[data-day-label]")
      let active = ""
      for (const el of sections) {
        const rect = el.getBoundingClientRect()
        if (rect.top <= 130) active = el.dataset.dayLabel || ""
        else break
      }
      if (!active && sections[0]) active = sections[0].dataset.dayLabel || ""
      setScrollDate(active)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setScrollDate(""), 850)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.clearTimeout(timer)
    }
  }, [groups.length])
  const showSkeleton = useDelayedFlag(isLoading && !items)
  const dimList = useDelayedFlag(isFetching && !!items, 240, 300)
  const hasFilters = Boolean(filters.q || filters.type || filters.account_id || filters.category_id || filters.tag || filters.start || filters.end || filters.min_amount_cents || filters.max_amount_cents)
  const scopedByTime = Boolean(filters.month || filters.start || filters.end)

  if (isError && !items?.length) {
    return <EmptyState kind="failed" title="交易明细加载失败" action={<Button size="sm" onClick={onRetry}>重试</Button>} />
  }
  return (
    <>
      {showSkeleton ? (
        <RowSkeletonList rows={6} />
      ) : isLoading && !items ? (
        <div className="min-h-[180px]" aria-busy="true" />
      ) : !items?.length ? (
        hasFilters ? (
          <EmptyState
            kind="no-results"
            title="没有匹配的交易"
            description="可调整关键词或清除当前筛选条件"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {filters.q && scopedByTime && (
                  <Button variant="primary" size="sm" className="rounded-[var(--radius-chip)]" onClick={() => updateFilters({ month: "", start: "", end: "" })}>在全部历史中搜索</Button>
                )}
                <Button variant="secondary" size="sm" className="rounded-[var(--radius-chip)]" onClick={resetFilters}>清空筛选</Button>
              </div>
            }
          />
        ) : (
          <EmptyState kind="first-use" title="本月还没有记账" description="记下第一笔收支，或通过 AI 一句话快速录入" action={<Button variant="primary" size="sm" className="rounded-[var(--radius-chip)]" onClick={() => quick()}>记一笔</Button>} />
        )
      ) : (
        <div ref={listRef} inert={disabled} className={cn("flex flex-col motion-safe:transition-opacity motion-safe:duration-150", disabled ? "pointer-events-none opacity-65" : dimList && "opacity-65")}>
          {scrollDate && (
            <div aria-hidden="true" className="sky-scroll-date-bubble">
              {scrollDate}
            </div>
          )}
          {!isLoading && (
            <div className="mb-1 hidden items-center gap-3 border-b border-[var(--edge)] pb-2 text-[11.5px] font-medium text-[var(--muted)] md:flex">
              <span aria-hidden className="h-8 w-8 shrink-0" />
              <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_6.5rem_8rem] gap-x-4 lg:grid-cols-[minmax(0,1fr)_7.5rem_10rem]">
                <span>交易</span><span className="text-right">分类</span><span className="text-right">账户</span>
              </div>
              <span className="w-28 shrink-0 text-right">金额</span>
              {(selectionMode || selectedIds.length > 0) && <span aria-hidden className="size-6 shrink-0" />}
              <span aria-hidden className="size-7 shrink-0" />
            </div>
          )}
          {groups.map((group, index) => (
            <div key={group.date} data-day-label={group.label} className={index > 0 ? "mt-5 md:mt-3" : undefined}>
              <div className={cn(
                "mb-1 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-1.5 text-[12px] font-medium text-[var(--muted)]",
                selectionMode || selectedIds.length > 0 ? "md:pr-[76px]" : "md:pr-10",
              )}>
                <span className="tabular-nums">{group.label}</span>
                <span className="flex shrink-0 items-center gap-3 font-semibold tabular-nums">
                  {group.incomeCents > 0 && <MoneyText value={group.incomeCents} signed className="text-[var(--income)]" />}
                  {group.expenseCents > 0 && <MoneyText value={-group.expenseCents} className="text-[var(--danger)]" />}
                </span>
              </div>
              <div className="divide-y divide-[var(--edge)]/55">
                {group.items.map((t) => (
                  <LedgerRow key={t.id} item={t} checked={selectedIds.includes(t.id)} selectionMode={selectionMode} hideDate onToggle={() => !disabled && onToggle(t)} onEdit={() => !disabled && onEdit(t)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
