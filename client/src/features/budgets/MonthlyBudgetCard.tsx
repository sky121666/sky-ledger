import { Pencil } from "lucide-react"
import type { BudgetSummary } from "@/types/api"
import { BentoCard, budgetStatusMeta, BudgetTrack, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"

export function MonthlyBudgetCard({
  monthly,
  onEdit,
}: {
  monthly: BudgetSummary
  onEdit: () => void
}) {
  const statusMeta = budgetStatusMeta[monthly.status] ?? budgetStatusMeta.unset

  return (
    <BentoCard
      span={12}
      title="本月预算"
      action={
        <Button variant="secondary" size="sm" onClick={onEdit}>
          <Pencil size={14} />
          编辑
        </Button>
      }
    >
      <BudgetTrack data={monthly} progress={monthly.month_progress_percent} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
        {monthly.status !== "unset" && (
          <Badge tone="neutral">
            每日可用 <MoneyText value={monthly.daily_available_cents} />
          </Badge>
        )}
        <Badge tone="neutral">剩余 {monthly.days_remaining} 天</Badge>
        <Badge tone="neutral">月进度 {monthly.month_progress_percent}%</Badge>
      </div>
    </BentoCard>
  )
}
