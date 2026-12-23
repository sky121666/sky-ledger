import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowRight, CalendarCheck, Check } from "lucide-react"
import { monthISO } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import { Button, EmptyState, MonthPicker, useConfirm } from "@/components/ui"
import { usePlanQuery, usePlanWrite, type Preview } from "./api"
import { LoadState } from "./PlanForm"

function PreviewRows({ data, refresh }: { data: Preview; refresh: () => void }) {
  const confirm = useConfirm()
  const { busy, error, submit } = usePlanWrite()
  const [selected, setSelected] = useState<number[]>([])
  const apply = async () => {
    const accepted = await confirm({
      title: `确认结转 ${selected.length} 项预算？`,
      description: `所选余额将加到 ${data.next_month} 的对应预算。每项只能结转一次，后续补记支出不会自动调整。`,
      confirmLabel: "确认结转",
    })
    if (!accepted) return
    await submit(() => ({
      path: "rollover",
      body: { month: data.month, preview_token: data.preview_token, budget_ids: selected, confirm: true },
    }))
  }
  if (!data.items.length) return (
    <EmptyState icon={CalendarCheck} title={`${data.month} 没有预算`} description="可以切换来源月，或先为这个月设置总预算和分类预算。"
      action={<Link className="text-sm text-[var(--accent-ink)]" to={`/budgets?month=${data.month}`}>前往预算</Link>} />
  )
  return (
    <>
      <p className="mb-2 text-[13px] text-[var(--muted)]">
        勾选要加到 {data.next_month} 的余额。总预算和分类预算分别计算，超支不转入下月。
      </p>
      {data.items.map((row) => {
        const ready = row.amount_cents > 0
        const checked = selected.includes(row.budget_id)
        return (
          <label key={row.budget_id} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm break-all has-enabled:cursor-pointer">
            <span className="flex min-w-0 items-center gap-3">
              <input aria-label={`结转${row.name}`} type="checkbox" className="peer sr-only"
                disabled={!ready || busy} checked={checked} onChange={(e) => setSelected(e.target.checked
                  ? [...selected, row.budget_id] : selected.filter((id) => id !== row.budget_id))} />
              <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-[var(--radius-chip)] bg-[var(--slot-hover)] text-transparent ring-[var(--accent)] ring-offset-2 peer-checked:bg-[var(--accent)] peer-checked:text-[var(--on)] peer-focus-visible:ring-2 peer-disabled:opacity-40">
                <Check size={12} />
              </span>
              <span className="grid min-w-0 gap-1">
                <strong className="truncate font-medium">{row.name}</strong>
                <span className="flex flex-wrap gap-x-3 text-xs text-[var(--muted)]">
                  <span>预算 <MoneyText value={row.limit_cents} /></span>
                  <span>已用 <MoneyText value={row.spent_cents} /></span>
                </span>
              </span>
            </span>
            <span className="grid min-w-0 gap-1 md:text-right max-md:pl-7">
              {ready ? (
                <>
                  <span className="text-[var(--accent-ink)]">可转 <MoneyText value={row.amount_cents} /></span>
                  <span className="flex flex-wrap items-center gap-1 text-xs text-[var(--muted)]">
                    下月额度 <MoneyText value={row.before_cents} /> <ArrowRight size={13} /> <MoneyText value={row.after_cents} />
                  </span>
                </>
              ) : row.applied_cents ? <span>已结转 <MoneyText value={row.applied_cents} /></span> : <span>无可转余额</span>}
            </span>
          </label>
        )
      })}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Link className="text-[13px] text-[var(--accent-ink)]" to={`/budgets?month=${data.next_month}`}>查看 {data.next_month} 的预算</Link>
        <Button variant="primary" loading={busy} disabled={!selected.length || !!error} onClick={apply}>结转所选（{selected.length}）</Button>
      </div>
      {error && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--danger)]">
        {error}<Button onClick={refresh}>重新预览</Button>
      </div>}
    </>
  )
}

export function Rollover({ month }: { month: string | null }) {
  const [source, setSource] = useState(month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month < monthISO() ? month : "")
  const query = usePlanQuery<Preview>(source ? `rollover?month=${encodeURIComponent(source)}` : "rollover")
  const [attempt, reset] = useState(0)
  return (
    <BentoCard title="结转预览" action={
      <MonthPicker value={source || query.data?.month || monthISO()} onChange={setSource} />
    }>
      {query.error || !query.data ? <LoadState query={query} /> :
        <PreviewRows key={query.data.preview_token + attempt} data={query.data} refresh={async () => {
          await query.refetch()
          reset((n) => n + 1)
        }} />}
    </BentoCard>
  )
}
