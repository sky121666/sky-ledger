import { Pencil } from "lucide-react"
import type { BudgetSummary } from "@/types/api"
import { BentoCard, budgetStatusMeta, MoneyText, RingGauge, StatTile } from "@/components/bento"
import { Badge, Button } from "@/components/ui"

const toneOf = (status: BudgetSummary["status"]): "accent" | "warn" | "danger" =>
  status === "over" ? "danger" : status === "near" ? "warn" : "accent"

export function MonthlyBudgetCard({
  monthly,
  onEdit,
}: {
  monthly: BudgetSummary
  onEdit: () => void
}) {
  const statusMeta = budgetStatusMeta[monthly.status] ?? budgetStatusMeta.unset
  const limit = monthly.limit_cents ?? monthly.monthly_limit_cents ?? 0
  const tone = toneOf(monthly.status)
  const over = monthly.remaining_cents < 0

  return (
    <BentoCard
      span={12}
      title="本月总预算"
      action={
        <Button variant="secondary" size="sm" onClick={onEdit}>
          <Pencil size={14} />
          编辑
        </Button>
      }
    >
      {monthly.status === "unset" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl bg-[var(--slot)]/65 py-10 text-center">
          <p className="m-0 text-[13.5px] text-[var(--muted)]">尚未设定月度总预算</p>
          <Button variant="primary" size="sm" onClick={onEdit}>
            设定总预算
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-12 items-center gap-5 max-md:grid-cols-1 max-md:gap-4">
          <div className="col-span-5 flex items-center gap-5 max-md:col-span-1 max-sm:gap-4">
            <RingGauge
              size={108}
              strokeWidth={9}
              percent={monthly.usage_percent}
              pacePercent={monthly.month_progress_percent}
              tone={tone}
              label={`${monthly.usage_percent}%`}
              sub="已用"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] font-medium text-[var(--muted)]">{over ? "已超支" : "剩余可用"}</span>
                <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
              </div>
              <MoneyText
                value={Math.abs(monthly.remaining_cents)}
                big
                className={over ? "mt-1 text-[var(--danger)]" : "mt-1"}
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] tabular-nums text-[var(--muted)]">
                {over ? (
                  <span>本月剩 {monthly.days_remaining} 天 · 已用 {monthly.usage_percent}%（月进度 {monthly.month_progress_percent}%）</span>
                ) : (
                  <>
                    <span>剩 {monthly.days_remaining} 天 · 日均可用 <MoneyText value={monthly.daily_available_cents} className="font-semibold text-[var(--ink-secondary)]" /></span>
                    <span aria-hidden className="max-sm:hidden">·</span>
                    <span>月进度 {monthly.month_progress_percent}%</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="col-span-7 grid grid-cols-3 gap-2 sm:gap-2.5 max-md:col-span-1 [&>*]:min-w-0 max-sm:[&>*]:px-2.5 max-sm:[&_strong]:text-[12px]">
            <StatTile label="已花" value={<MoneyText value={monthly.spent_cents} />} dotColor="var(--ink)" />
            <StatTile label="总预算" value={<MoneyText value={limit} />} dotColor="var(--accent)" />
            <StatTile
              label="日均可用"
              value={<MoneyText value={monthly.daily_available_cents} />}
              hint={`剩 ${monthly.days_remaining} 天`}
            />
          </div>
        </div>
      )}
    </BentoCard>
  )
}
