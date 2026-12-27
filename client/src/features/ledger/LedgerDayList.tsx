import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useWindowVirtualizer } from "@tanstack/react-virtual"
import { Button, EmptyState, RowSkeletonList, useDelayedFlag } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import type { Transaction } from "@/types/api"
import type { LedgerFilters } from "./api"
import { LEDGER_GRID_COLS, LEDGER_GRID_COLS_SELECT, LedgerRow } from "./LedgerRow"
import { groupTransactionsByDate } from "./LedgerSummaryStrip"
import { estimateLedgerRowSize, flattenLedgerGroups, type LedgerVirtualRow } from "./ledgerVirtualRows"

export function LedgerDayList({
  items, isError, onRetry, disabled, isLoading, isFetching, filters, updateFilters, resetFilters,
  selectedIds, selectionMode, tagColors, onToggle, onEdit,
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
  tagColors?: ReadonlyMap<string, string | undefined>
  onToggle: (item: Transaction) => void
  onEdit: (item: Transaction) => void
}) {
  const { quick } = useApp()
  const groups = useMemo(() => groupTransactionsByDate(items ?? []), [items])
  const rows = useMemo(() => flattenLedgerGroups(groups), [groups])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  const [scrollDate, setScrollDate] = useState("")

  useLayoutEffect(() => {
    const updateMargin = () => setScrollMargin(listRef.current?.offsetTop ?? 0)
    updateMargin()
    if (typeof window === "undefined") return
    window.addEventListener("resize", updateMargin, { passive: true })
    return () => window.removeEventListener("resize", updateMargin)
  }, [rows.length, selectionMode])

  const hasViewport =
    typeof window !== "undefined" &&
    typeof ResizeObserver !== "undefined" &&
    document.documentElement.clientHeight > 0

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (index) => estimateLedgerRowSize(rows[index]),
    overscan: 8,
    scrollMargin,
    enabled: hasViewport && rows.length > 0,
    getItemKey: (index) => rows[index]?.key ?? index,
  })
  const virtualItems = virtualizer.getVirtualItems()
  const canVirtualize = hasViewport && rows.length > 0 && virtualItems.length > 0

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
      const visible = virtualizer.getVirtualItems()
      const anchor = window.scrollY - scrollMargin + 130
      const first = visible.find((item) => item.end > anchor) ?? visible[0]
      const active = (first ? rows[first.index]?.label : "") || groups[0]?.label || ""
      setScrollDate(active)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setScrollDate(""), 850)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.clearTimeout(timer)
    }
  }, [groups, rows, scrollMargin, virtualizer])

  const showSkeleton = useDelayedFlag(isLoading && !items)
  const dimList = useDelayedFlag(isFetching && !!items, 240, 300)
  const hasFilters = Boolean(filters.q || filters.type || filters.account_id || filters.category_id || filters.tag || filters.start || filters.end || filters.min_amount_cents || filters.max_amount_cents)
  const scopedByTime = Boolean(filters.month || filters.start || filters.end)

  const renderRow = (row: LedgerVirtualRow) => {
    if (row.kind === "header") {
      return (
        <div data-day-label={row.label} className={row.groupIndex > 0 ? "mt-5 md:mt-3" : undefined}>
          <div className="mb-1 border-b border-[var(--edge)] px-3 py-1.5 text-[12px] font-medium tabular-nums text-[var(--muted)]">
            {row.label}
          </div>
        </div>
      )
    }
    const { tx, rowIndex } = row
    return (
      <div className={cn("py-0.5", rowIndex > 0 && "border-t border-[var(--edge)]/45")}>
        <LedgerRow
          item={tx}
          checked={selectedSet.has(tx.id)}
          selectionMode={selectionMode}
          hideDate
          tagColors={tagColors}
          onToggle={() => !disabled && onToggle(tx)}
          onEdit={() => !disabled && onEdit(tx)}
        />
      </div>
    )
  }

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
            <div className={cn(
              "mb-1.5 hidden border-b border-[var(--edge)] px-3 pb-2 text-[11.5px] font-medium text-[var(--muted)]",
              selectionMode || selectedIds.length > 0 ? LEDGER_GRID_COLS_SELECT : LEDGER_GRID_COLS,
            )}>
              <span className="col-span-2">交易</span>
              <span className="text-right">分类</span>
              <span className="text-right">账户</span>
              <span className="text-right">金额</span>
              {(selectionMode || selectedIds.length > 0) && <span aria-hidden />}
              <span aria-hidden />
            </div>
          )}
          {canVirtualize ? (
            <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
              {virtualItems.map((item) => {
                const row = rows[item.index]
                if (!row) return null
                return (
                  <div
                    key={item.key}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    className="flow-root w-full"
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                    }}
                  >
                    {renderRow(row)}
                  </div>
                )
              })}
            </div>
          ) : (
            rows.map((row) => <div key={row.key}>{renderRow(row)}</div>)
          )}
        </div>
      )}
    </>
  )
}
