import { BentoCard, MoneyText, StatTile, StepCapsules } from "@/components/bento"
import { Badge, Button, EmptyState, Skeleton, useDelayedFlag } from "@/components/ui"
import { currentDueCents, useInstallmentPlans, type OpenEditor } from "./api"

export function PlanGrid({ open }: { open: OpenEditor }) {
  const { data, isLoading } = useInstallmentPlans()
  const showSkeleton = useDelayedFlag(isLoading && !data)
  if (showSkeleton) {
    return (
      <>
        <Skeleton className="col-span-6 h-[220px] rounded-[var(--radius-card)] max-md:col-span-12" />
        <Skeleton className="col-span-6 h-[220px] rounded-[var(--radius-card)] max-md:col-span-12" />
      </>
    )
  }
  if (!data) return isLoading ? <div className="col-span-12 h-[220px]" aria-hidden /> : null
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
  return rows.map((row) => {
    const settled = row.status === "paid" || row.remaining_cents <= 0
    return (
      <BentoCard
        key={row.id}
        span={6}
        className="justify-between gap-4"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--ink)]">{row.name}</span>
            {row.account_name && <Badge>{row.account_name}</Badge>}
          </span>
        }
        action={
          <Button size="sm" variant="ghost" onClick={() => open(row)}>
            编辑
          </Button>
        }
      >
        <div>
          <div className="text-[11.5px] font-medium text-[var(--muted)]">{settled ? "已还清" : "剩余待还"}</div>
          <MoneyText big value={row.remaining_cents} className="mt-0.5" />
        </div>

        <div className="flex flex-col gap-2">
          <StepCapsules total={row.total_periods} completed={row.paid_periods} highlightNext={!settled} />
          <div className="flex items-center justify-between text-[12px] tabular-nums text-[var(--muted)]">
            <span>
              已还 {row.paid_periods} / {row.total_periods} 期
            </span>
            <span>
              总额 <MoneyText value={row.total_cents} className="font-medium text-[var(--ink-secondary)]" />
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <StatTile label="本期应还" value={<MoneyText value={currentDueCents(row)} />} />
          <StatTile
            label="本期还款日"
            value={settled ? "已结清" : row.next_due_date || `每月 ${row.due_day} 日`}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          {!settled && row.next_due_date ? (
            <Badge tone="warn">到期 {row.next_due_date}</Badge>
          ) : (
            <span />
          )}
          {settled ? (
            <Badge tone="accent">已结清</Badge>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => open(row, true)}>
              还款
            </Button>
          )}
        </div>
      </BentoCard>
    )
  })
}
