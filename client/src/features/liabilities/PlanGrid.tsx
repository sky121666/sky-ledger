import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { useApiList } from "@/core"
import type { InstallmentPlan } from "@/types/api"
import { endpoint, type OpenEditor } from "./api"
export function PlanGrid({ open }: { open: OpenEditor }) {
  const rows = useApiList<InstallmentPlan>(endpoint("plans"))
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
