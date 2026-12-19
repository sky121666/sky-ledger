import { Pencil, Plus } from "lucide-react"
import type { BudgetSummary, CategoryBudget } from "@/types/api"
import { BentoCard, budgetStatusMeta, MoneyText, RingGauge, SegmentedBar, StatTile } from "@/components/bento"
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
      span={7}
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
        <div className="flex flex-1 flex-col justify-between gap-4">
          <div className="flex items-center gap-5 max-sm:flex-col max-sm:items-start max-sm:gap-3.5">
            <RingGauge
              size={112}
              strokeWidth={9}
              percent={monthly.usage_percent}
              pacePercent={monthly.month_progress_percent}
              tone={tone}
              label={`${monthly.usage_percent}%`}
              sub="已用"
            />
            <div className="w-full min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] font-medium text-[var(--muted)]">{over ? "已超支" : "剩余可用"}</span>
                <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
              </div>
              <MoneyText
                value={Math.abs(monthly.remaining_cents)}
                big
                className={over ? "mt-1 text-[var(--danger)]" : "mt-1"}
              />
              <div className="mt-2.5 flex items-center gap-2">
                <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--slot)]">
                  <div
                    className="h-full rounded-full bg-[var(--ink)]/35 transition-[width] duration-500"
                    style={{ width: `${Math.min(100, Math.max(0, monthly.month_progress_percent))}%` }}
                  />
                </div>
                <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--muted)]">
                  月进度 {monthly.month_progress_percent}% · 剩 {monthly.days_remaining} 天
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
            <StatTile label="已支出" value={<MoneyText value={monthly.spent_cents} />} dotColor="var(--ink)" />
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

export function BudgetAllocationCard({
  monthly,
  items,
  onAdd,
}: {
  monthly: BudgetSummary
  items: CategoryBudget[]
  onAdd: () => void
}) {
  const normalCount = items.filter((c) => c.status === "normal").length
  const nearCount = items.filter((c) => c.status === "near").length
  const overCount = items.filter((c) => c.status === "over").length
  const diff = monthly.usage_percent - monthly.month_progress_percent
  const hasPace = monthly.status !== "unset"

  const segments = items.map((c, idx) => ({
    key: String(c.category_id),
    label: c.category_name,
    value: Math.max(c.spent_cents, c.limit_cents > 0 ? Math.round(c.limit_cents * 0.05) : 0),
    color: c.status === "over" ? "var(--danger)" : c.status === "near" ? "var(--warn)" : "var(--accent)",
    opacity: c.status === "normal" ? Math.max(0.32, 1 - idx * 0.16) : 1,
  }))

  return (
    <BentoCard
      span={5}
      title="预算结构"
      action={<Badge tone="neutral">{items.length} 项分类</Badge>}
    >
      <div className="flex flex-1 flex-col justify-between gap-4">
        <div className="grid grid-cols-3 gap-2">
          <StatTile label="正常" value={normalCount} dotColor="var(--accent)" />
          <StatTile label="接近上限" value={nearCount} dotColor="var(--warn)" />
          <StatTile label="已超支" value={overCount} dotColor="var(--danger)" />
        </div>

        {items.length > 0 ? (
          <div className="rounded-[14px] bg-[var(--slot)]/50 px-3.5 py-3">
            <div className="mb-2 text-[11.5px] font-medium text-[var(--muted)]">分类消耗分布</div>
            <SegmentedBar segments={segments} heightClass="h-2.5" showLegend />
          </div>
        ) : (
          <button
            type="button"
            onClick={onAdd}
            className="flex cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-dashed border-[var(--edge-strong)] bg-[var(--slot)]/40 py-4 text-[13px] font-medium text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--ink)]"
          >
            <Plus size={14} />
            添加分类预算
          </button>
        )}

        <div className="flex items-center justify-between gap-2 rounded-[14px] bg-[var(--slot)]/75 px-3.5 py-2.5 text-[12.5px]">
          <span className="font-medium text-[var(--muted)]">消耗 vs 时间进度</span>
          {!hasPace ? (
            <Badge tone="neutral">未设预算</Badge>
          ) : diff > 5 ? (
            <Badge tone="warn">快于时间进度 {diff}%</Badge>
          ) : (
            <Badge tone="accent">消耗节奏稳健</Badge>
          )}
        </div>
      </div>
    </BentoCard>
  )
}
