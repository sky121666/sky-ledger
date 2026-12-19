import { BentoCard, MoneyText, CleanRow } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { useApiList } from "@/core"
import type { LendingItem } from "@/types/api"
import { endpoint, type OpenEditor } from "./api"
export function LendingGrid({ open }: { open: OpenEditor }) {
  const rows = useApiList<LendingItem>(endpoint("lendings"))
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
            <summary className="cursor-pointer text-sm text-[var(--muted)]">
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
