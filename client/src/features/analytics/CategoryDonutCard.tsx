import { CategoryTrendModal } from "./CategoryTrendModal"
import { TagAnalyticsCard } from "./TagAnalyticsCard"
import { useIsMobile } from "@/lib/useScrollFold"
import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { useApp } from "@/core"
import type { CategoryRank } from "@/types/api"
import { BentoCard, MoneyText, RankList, RoundedDonutChart } from "@/components/bento"
import { Button, SegmentedControl } from "@/components/ui"
import { ledgerPeriod, type AnalyticsFlowType, type AnalyticsPeriod } from "./api"

const FLOW_ITEMS: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function CategoryDonutCard({
  rows,
  totalCents,
  flowType,
  onFlowTypeChange,
  period,
  monthValue, start, end, isError, onRetry,
  dimension = "category",
  onDimensionChange,
}: {
  isError?: boolean
  onRetry?: () => void
  rows: CategoryRank[]
  totalCents: number
  flowType: AnalyticsFlowType
  onFlowTypeChange: (next: AnalyticsFlowType) => void
  period: AnalyticsPeriod
  start?: string; end?: string
  monthValue: string
  dimension?: "category" | "tags"
  onDimensionChange?: (next: "category" | "tags") => void
}) {
  const isMobile = useIsMobile()
  const hidden = useApp().prefs.hide_amounts
  const [trendRow, setTrendRow] = useState<CategoryRank | null>(null)
  const endMonth = period === "year" ? monthValue.slice(0, 4) + "-12" : period === "custom" ? end?.slice(0, 7) || monthValue : monthValue
  const nav = useNavigate()
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const selected = hoverIdx !== null ? rows[hoverIdx] : undefined

  const positiveRows = rows.filter((row) => row.amount_cents > 0)
  const positiveCount = positiveRows.length
  const tail = hoverIdx === -1 ? positiveRows.slice(6) : []
  const amount = tail.reduce((sum, row) => sum + row.amount_cents, 0)
  const other = tail.length ? {
    name: "其他",
    amount_cents: amount,
    tx_count: tail.reduce((sum, row) => sum + (row.tx_count ?? 0), 0),
    percent: amount / positiveRows.reduce((sum, row) => sum + row.amount_cents, 0) * 100,
  } : undefined
  const hoverRow = selected ?? other
  const topPct = positiveRows[0]?.percent ?? 0
  const rawAmount = hoverRow?.amount_cents ?? totalCents
  const displayAmount = flowType === "expense" && rawAmount > 0 ? -rawAmount : rawAmount
  const amountColor = flowType === "expense" && rawAmount > 0
    ? "text-[var(--danger)]"
    : flowType === "income" && rawAmount > 0
      ? "text-[var(--income)]"
      : "text-[var(--ink)]"
  const centerLabel = isMobile
    ? (hoverRow ? (other ? "其他" : hoverRow.name) : "合计")
    : hoverRow && `${hoverRow.name} · ${Number(hoverRow.percent).toFixed(1)}%`
  const centerText = isMobile
    ? (hoverRow ? (hidden ? "••••" : `${Number(hoverRow.percent).toFixed(0)}%`) : `${positiveCount} 项`)
    : undefined

  const drillToLedger = (row: CategoryRank) => {
    const qs = new URLSearchParams()
    if (flowType === "income" || row.category_id == null) qs.set("type", flowType)
    for (const [key, value] of Object.entries(ledgerPeriod(period, monthValue, start, end))) qs.set(key, value)
    qs.set("category_id", String(row.category_id ?? 0))
    nav(`/ledger?${qs.toString()}`)
  }

  return (
    <BentoCard
      span={5}
      title={dimension === "tags" ? "标签分析" : "分类构成"}
      action={
        <SegmentedControl
          value={flowType}
          onChange={(next) => {
            setHoverIdx(null)
            onFlowTypeChange(next)
          }}
          items={FLOW_ITEMS}
          className="p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"
        />
      }
    >
      {onDimensionChange && (
        <div className="mb-3 flex gap-4 border-b border-[var(--edge)]" role="group" aria-label="构成维度">
          {([["category", "分类"], ["tags", "标签"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={dimension === key}
              onClick={() => {
                setHoverIdx(null)
                onDimensionChange(key)
              }}
              className={dimension === key
                ? "-mb-px cursor-pointer border-b-2 border-[var(--ink)] pb-2 text-[13px] font-semibold text-[var(--ink)]"
                : "-mb-px cursor-pointer border-b-2 border-transparent pb-2 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {dimension === "tags" ? (
        <div className={isMobile ? undefined : "h-[320px] overflow-y-auto pr-1"}>
          <TagAnalyticsCard embedded period={period} monthValue={monthValue} start={start} end={end} flowType={flowType} />
        </div>
      ) : (
        <div className={isMobile ? undefined : "flex h-[320px] items-center gap-5"}>
          {positiveCount > 0 && (
            <div className={isMobile
              ? "mb-3 flex items-center gap-3.5 rounded-[var(--radius-slot)] bg-[var(--slot)]/45 p-3"
              : "shrink-0 self-center"}>
              <RoundedDonutChart
                rows={rows}
                size={isMobile ? 136 : 164}
                activeIndex={hoverIdx}
                onHoverIndex={setHoverIdx}
                centerLabel={centerLabel}
                centerValue={hoverRow?.amount_cents ?? totalCents}
                centerText={centerText}
              />
              {isMobile && (
                <div className="min-w-0 flex-1 text-xs text-[var(--muted)]">
                  {other && <p>其他 · 共 {tail.length} 项</p>}
                  <p>{other ? `${other.tx_count} 笔` : hoverRow ? `当前选中 · ${hoverRow.tx_count} 笔` : "轻点扇区查看占比"}</p>
                  <MoneyText
                    value={displayAmount}
                    signed={flowType === "income" && rawAmount > 0}
                    className={`mt-0.5 block [overflow-wrap:anywhere] text-[18px] font-bold ${amountColor}`}
                  />
                  <p>{hoverRow ? "占比" : "榜首占比"} {Number(hoverRow?.percent ?? topPct).toFixed(1)}%</p>
                  {selected && (
                    <button type="button" className="mt-1 py-1 font-medium text-[var(--accent)]" onClick={() => drillToLedger(selected)}>
                      查看明细 →
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className={isMobile ? "min-w-0" : "relative flex h-full min-w-0 flex-1 flex-col"}>
            {isError && !rows.length ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 py-6 text-sm">
                <p>分类构成暂不可用</p>
                <Button variant="secondary" size="sm" onClick={onRetry}>重试</Button>
              </div>
            ) : (
              <>
                {!isMobile && rows.length > 0 && (
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[11.5px] tabular-nums text-[var(--muted)]">
                    <span>共 {rows.length} 项</span>
                    {rows.length > 5 && <span>可滚动查看</span>}
                  </div>
                )}
                <div
                  className={isMobile
                    ? undefined
                    : "min-h-0 flex-1 overflow-y-auto pr-1.5 pb-4 [scrollbar-gutter:stable]"}
                >
                  <RankList rows={rows} activeIndex={hoverIdx} onHoverIndex={setHoverIdx} onSelectRow={drillToLedger} onInspectRow={setTrendRow} />
                </div>
                {!isMobile && rows.length > 5 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[var(--card)] via-[var(--card)]/70 to-transparent"
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
      {trendRow && <CategoryTrendModal row={trendRow} type={flowType} endMonth={endMonth} onClose={() => setTrendRow(null)} />}
    </BentoCard>
  )
}
