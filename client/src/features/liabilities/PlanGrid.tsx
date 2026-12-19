import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button, EmptyState, Skeleton, useDelayedFlag } from "@/components/ui"
import { useInstallmentPlans, type OpenEditor } from "./api"
export function PlanGrid({ open }: { open: OpenEditor }) {
  const { data, isLoading } = useInstallmentPlans()
  const showSkeleton = useDelayedFlag(isLoading && !data)
  if (showSkeleton) {
    return (
      <>
        <Skeleton className="col-span-6 h-[180px] rounded-[22px] max-md:col-span-12" />
        <Skeleton className="col-span-6 h-[180px] rounded-[22px] max-md:col-span-12" />
      </>
    )
  }
  if (!data) return isLoading ? <div className="col-span-12 h-[180px]" aria-hidden /> : null
  const rows = data.items ?? []
  if (rows.length === 0) {
    return (
      <BentoCard span={12}>
        <EmptyState
          kind="first-use"
          title="暂无分期计划"
          description="录入信用卡或消费分期，自动追踪已还期数与本月待还"
          action={
            <Button variant="primary" size="sm" onClick={() => open()}>
              新增分期
            </Button>
          }
        />
      </BentoCard>
    )
  }
  return rows.map((row) => (
    <BentoCard
      key={row.id}
      span={6}
      title={row.name}
      action={
        <Button size="sm" variant="ghost" onClick={() => open(row)}>
          编辑
        </Button>
      }
    >
      <MoneyText big value={row.remaining_cents} />
      <div className="my-4 flex items-center gap-3 text-sm tabular-nums">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--slot)]">
          <div
            className="h-full rounded-full bg-[var(--accent)]"
            style={{ width: Math.min(100, (100 * row.paid_periods) / Math.max(1, row.total_periods)) + "%" }}
          />
        </div>
        {row.paid_periods} / {row.total_periods} 期
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {row.remaining_cents > 0 && row.next_due_date && <Badge tone="warn">{row.next_due_date}</Badge>}
        {row.account_name && <Badge>{row.account_name}</Badge>}
        <div className="ml-auto">
          {row.remaining_cents > 0 ? (
            <Button variant="primary" onClick={() => open(row, true)}>
              还款
            </Button>
          ) : (
            <Badge tone="accent">已结清</Badge>
          )}
        </div>
      </div>
    </BentoCard>
  ))
}
