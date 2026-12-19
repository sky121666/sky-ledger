import type { CategoryRank } from "@/types/api"
import { BentoCard, RankList, RoundedDonutChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { AnalyticsFlowType } from "./api"

const FLOW_ITEMS: Record<AnalyticsFlowType, string> = {
  expense: "支出",
  income: "收入",
}

export function CategoryDonutCard({
  rows,
  totalCents,
  flowType,
  onFlowTypeChange,
}: {
  rows: CategoryRank[]
  totalCents: number
  flowType: AnalyticsFlowType
  onFlowTypeChange: (next: AnalyticsFlowType) => void
}) {
  return (
    <BentoCard
      span={5}
      title="分类构成"
      action={<SegmentedControl value={flowType} onChange={onFlowTypeChange} items={FLOW_ITEMS} />}
    >
      {rows.length > 0 && totalCents > 0 && (
        <div className="mb-4 flex justify-center">
          <RoundedDonutChart rows={rows} size={168} />
        </div>
      )}
      <RankList rows={rows} />
    </BentoCard>
  )
}
