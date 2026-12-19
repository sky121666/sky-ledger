import { BentoCard, MoneyText, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, Skeleton, useDelayedFlag } from "@/components/ui"
import { useLendings, type OpenEditor } from "./api"
export function LendingGrid({ open }: { open: OpenEditor }) {
  const { data, isLoading } = useLendings()
  const showSkeleton = useDelayedFlag(isLoading && !data)
  if (showSkeleton) {
    return (
      <>
        <Skeleton className="col-span-6 h-[170px] rounded-[22px] max-md:col-span-12" />
        <Skeleton className="col-span-6 h-[170px] rounded-[22px] max-md:col-span-12" />
      </>
    )
  }
  if (!data) return isLoading ? <div className="col-span-12 h-[170px]" aria-hidden /> : null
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
    return (
      <BentoCard
        key={row.id}
        span={6}
        title={
          <span className="flex items-center gap-2">
            <Badge tone={lent ? "accent" : "neutral"}>{lent ? "借出" : "借入"}</Badge>
            {row.counterparty}
          </span>
        }
        action={
          <Button size="sm" variant="ghost" onClick={() => open(row)}>
            编辑
          </Button>
        }
      >
        <MoneyText big value={row.remaining_cents} />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {row.due_date && <Badge>{row.due_date} 到期</Badge>}
          <div className="ml-auto">
            {row.remaining_cents > 0 ? (
              <Button variant="primary" onClick={() => open(row, true)}>
                {lent ? "收款" : "还款"}
              </Button>
            ) : (
              <Badge tone="accent">已结清</Badge>
            )}
          </div>
        </div>
        {!!row.records?.length && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm tabular-nums text-[var(--muted)]">
              {lent ? "收款" : "还款"}记录 · {row.records.length}
            </summary>
            {row.records.map((record) => (
              <CleanRow key={record.id} title={record.occurred_on} sub={record.remark}>
                <MoneyText value={record.amount_cents} />
              </CleanRow>
            ))}
          </details>
        )}
      </BentoCard>
    )
  })
}
