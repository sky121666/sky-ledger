import { useState } from "react"
import { useNavigate } from "react-router-dom"
import type { CategoryRank } from "@/types/api"
import { BentoCard, RankList, RoundedDonutChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { AnalyticsFlowType, AnalyticsPeriod } from "./api"

const FLOW_ITEMS: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function CategoryDonutCard({
  rows,
  totalCents,
  flowType,
  onFlowTypeChange,
  period,
  monthValue,
}: {
  rows: CategoryRank[]
  totalCents: number
  flowType: AnalyticsFlowType
  onFlowTypeChange: (next: AnalyticsFlowType) => void
  period: AnalyticsPeriod
  monthValue: string
}) {
  const nav = useNavigate()
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const hoverRow = hoverIdx !== null ? rows[hoverIdx] : undefined

  const drillToLedger = (row: CategoryRank) => {
    const qs = new URLSearchParams()
    if (flowType === "income") qs.set("type", flowType)
    if (period === "year") {
      const year = monthValue.slice(0, 4)
      qs.set("start", `${year}-01-01`)
      qs.set("end", `${year}-12-31`)
    } else {
      qs.set("month", monthValue)
    }
    if (row.category_id) qs.set("category_id", String(row.category_id))
    nav(`/ledger?${qs.toString()}`)
  }

  return (
    <BentoCard
      span={5}
      title="分类构成"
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
      <div className="flex flex-wrap items-center justify-center gap-4">
        {rows.some((r) => r.amount_cents > 0) && (
          <div className="shrink-0">
            <RoundedDonutChart
              rows={rows}
              size={168}
              activeIndex={hoverIdx}
              onHoverIndex={setHoverIdx}
              centerLabel={hoverRow ? `${hoverRow.name} · ${Number(hoverRow.percent).toFixed(1)}%` : undefined}
              centerValue={hoverRow?.amount_cents ?? totalCents}
            />
          </div>
        )}
        <div className="min-w-0 flex-[1_1_260px]">
          <RankList
            rows={rows}
            activeIndex={hoverIdx}
            onHoverIndex={setHoverIdx}
            onSelectRow={(row) => drillToLedger(row)}
          />
        </div>
      </div>
    </BentoCard>
  )
}
