import { BentoCard, CleanRow, MoneyText, StepCapsules } from "@/components/bento"
import { Badge, Button, EmptyState, Skeleton, useDelayedFlag } from "@/components/ui"
import { useLendings, type OpenEditor } from "./api"

export function LendingGrid({ open }: { open: OpenEditor }) {
  const { data, isLoading } = useLendings()
  const showSkeleton = useDelayedFlag(isLoading && !data)
  if (showSkeleton) {
    return (
      <>
        <Skeleton className="col-span-12 h-[210px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
        <Skeleton className="col-span-12 h-[210px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
        <Skeleton className="col-span-12 h-[210px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
      </>
    )
  }
  if (!data) return isLoading ? <div className="col-span-12 h-[210px]" aria-hidden /> : null
  const rows = data.items ?? []
  if (rows.length === 0) {
    return (
      <BentoCard span={12}>
        <EmptyState
          kind="first-use"
          title="暂无借入或借出记录"
          description="记录往来借款与收还款进度，应收应付一目了然"
          action={
            <Button variant="primary" size="sm" onClick={() => open()}>
              新增借贷
            </Button>
          }
        />
      </BentoCard>
    )
  }
  return rows.map((row) => {
    const lent = row.direction === "lent"
    const settled = row.remaining_cents <= 0
    const settledCents = Math.max(0, row.principal_cents - row.remaining_cents)
    const pct = row.principal_cents > 0 ? Math.min(100, Math.round((settledCents / row.principal_cents) * 100)) : 0
    const initial = row.counterparty.trim().slice(0, 1) || (lent ? "出" : "入")

    return (
      <BentoCard
        key={row.id}
        span="auto"
        className="col-span-12 justify-between gap-4 lg:col-span-6 xl:col-span-4"
        title={
          <span className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--slot)] text-[13px] font-semibold text-[var(--ink)]">
              {initial}
            </span>
            <span className="truncate font-semibold text-[var(--ink)]">{row.counterparty}</span>
            <Badge tone={lent ? "accent" : "warn"}>{lent ? "借出" : "借入"}</Badge>
          </span>
        }
        action={
          <Button size="sm" variant="ghost" onClick={() => open(row)}>
            编辑
          </Button>
        }
      >
        <div>
          <div className="text-[11.5px] font-medium text-[var(--muted)]">
            {settled ? (lent ? "已全额收回" : "已全额归还") : (lent ? "待收回" : "待归还")}
          </div>
          <MoneyText big value={settled ? row.principal_cents : row.remaining_cents} className="mt-0.5" />
        </div>

        <div className="flex flex-col gap-2">
          <StepCapsules total={10} completed={Math.round(pct / 10)} tone={lent ? "accent" : "warn"} />
          <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums text-[var(--muted)]">
            <span className="truncate">
              已结清 <MoneyText value={settledCents} className="font-medium text-[var(--ink-secondary)]" /> / 本金{" "}
              <MoneyText value={row.principal_cents} className="font-medium" />
            </span>
            <span className="shrink-0 font-semibold text-[var(--ink-secondary)]">{pct}%</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {!settled && row.due_date ? <Badge>{row.due_date} 到期</Badge> : <span />}
          {settled ? (
            <Badge tone="accent">已结清</Badge>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => open(row, true)}>
              {lent ? "收款" : "还款"}
            </Button>
          )}
        </div>

        {!!row.records?.length && (
          <details className="rounded-[14px] bg-[var(--slot)]/60 px-3 py-2">
            <summary className="cursor-pointer list-none text-[12.5px] font-medium tabular-nums text-[var(--ink-secondary)]">
              {lent ? "收款" : "还款"}记录 · {row.records.length} 笔
            </summary>
            <div className="mt-1.5 divide-y divide-[var(--edge)]">
              {row.records.map((record) => (
                <CleanRow key={record.id} title={record.occurred_on} sub={record.remark} className="border-0 py-1.5">
                  <MoneyText value={record.amount_cents} />
                </CleanRow>
              ))}
            </div>
          </details>
        )}
      </BentoCard>
    )
  })
}
