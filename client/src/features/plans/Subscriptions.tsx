import { daysUntil, subscriptionSummary } from "./estimates"
import { useState, type ReactNode } from "react"
import { Bell, CalendarDays, Plus } from "lucide-react"
import { todayISO } from "@/core"
import { BentoCard, BentoGrid, MoneyText, PageTopBar } from "@/components/bento"
import { Badge, Button, DatePicker, EmptyState, Field, Input, Select, useConfirm } from "@/components/ui"
import { periods, readAmount, usePlanQuery, usePlanWrite, useSubscriptions, type Candidate, type Subscription } from "./api"
import { Amount, LoadState, PlanForm } from "./PlanForm"

type Editor = { source?: Candidate | Subscription }

function SubscriptionEditor({ source, close }: Editor & { close: () => void }) {
  const sub = source && "id" in source ? source : undefined
  const [date, setDate] = useState(source?.anchor_on ?? todayISO())
  const [frequency, setFrequency] = useState<string>(source?.frequency ?? "monthly")
  return (
    <PlanForm title={sub ? "编辑订阅" : "添加订阅"} close={close} build={(form, key) => ({
      path: sub ? `subscriptions/${sub.id}` : "subscriptions",
      method: sub ? "PUT" : "POST",
      body: {
        ...sub ? { version: sub.version, status: sub.status } : { client_key: key, status: "active" },
        name: form.get("name"), amount_cents: readAmount(form), frequency, anchor_on: date,
        reminder_days: Number(form.get("days")),
      },
    })}>
      <Field label="订阅名称"><Input name="name" required maxLength={80} defaultValue={source?.name} placeholder="例如，音乐会员" /></Field>
      <Amount label="每期金额（元）" value={source?.amount_cents} />
      <Field label="续费周期">
        <Select ariaLabel="续费周期" value={frequency} onValueChange={setFrequency}
          options={Object.entries(periods).map(([value, label]) => ({ value, label }))} />
      </Field>
      <Field label="起始扣款日"><DatePicker ariaLabel="起始扣款日" value={date} onChange={setDate} /></Field>
      <p className="text-xs text-[var(--muted)]">按起始日期推算下次续费。遇到短月取月末，下期恢复原日期。</p>
      <Field label="提前提醒天数（0 为当天）">
        <Input type="number" name="days" required min={0} max={30} inputMode="numeric" defaultValue={sub?.reminder_days ?? 3} />
      </Field>
      <p className="text-xs text-[var(--muted)]">仅在账本内提醒。不会自动记账、扣款或发送外部消息。</p>
    </PlanForm>
  )
}

function SubscriptionRow({ sub, today, edit }: { sub: Subscription; today: string; edit: () => void }) {
  const { busy, error, submit } = usePlanWrite()
  const confirm = useConfirm()
  const active = sub.status === "active"
  const days = daysUntil(today, sub.next_on)
  const cancelled = sub.status === "cancelled"
  async function change(status: Subscription["status"]) {
    if (status === "cancelled" && !await confirm({
      title: "取消这项订阅提醒？", description: "账本会保留记录并停止提醒。请到服务商处另行关闭自动续费，已有周期交易也需单独管理。",
      confirmLabel: "取消提醒", destructive: true,
    })) return
    const { name, amount_cents, frequency, anchor_on, reminder_days, version } = sub
    await submit(() => ({
      path: `subscriptions/${sub.id}`, method: "PUT",
      body: { name, amount_cents, frequency, anchor_on, reminder_days, version, status },
    }))
  }
  return (
    <div className="grid gap-2.5 py-4 text-sm break-all first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="break-all font-medium">{sub.name}</strong>
        <span>{periods[sub.frequency]} <MoneyText value={sub.amount_cents} /></span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted)]">
        {active ? <>
          {sub.remind && <Badge tone="accent"><Bell size={13} />{sub.next_on === today ? "今天续费" : "即将续费"}</Badge>}
          {days > 0 && <span>还有 {days} 天</span>}
          {!sub.remind && days === 0 && <span>今天续费</span>}
          <span>下次扣款 {sub.next_on}</span>
          <span>{sub.reminder_days ? `提前 ${sub.reminder_days} 天提醒` : "当天提醒"}</span>
        </> : <span>{cancelled ? "已取消" : "已暂停"}</span>}
      </div>
      {sub.has_recurring && <p className="text-xs text-[var(--muted)]">有同名同额的自动周期交易，提醒开关不会停止该交易。</p>}
      {!cancelled && <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="soft" disabled={busy} onClick={edit}>编辑</Button>
        <Button size="sm" variant="soft" disabled={busy} onClick={() => change(active ? "paused" : "active")}>{active ? "暂停" : "恢复"}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => change("cancelled")}>取消提醒</Button>
      </div>}
      {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    </div>
  )
}

function Suggestions({ edit }: { edit: (editor: Editor) => void }) {
  const query = usePlanQuery<{ items: Candidate[] }>("candidates")
  if (query.error || !query.data) return <LoadState query={query} />
  return (
    <>
      {!query.data.items.length && <EmptyState size="card" title="暂未发现规律扣款" />}
      {query.data.items.map((row) => (
        <div key={row.name} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 text-sm">
            <div className="break-all font-medium">{row.name} · {periods[row.frequency]} <MoneyText value={row.amount_cents} /></div>
            <p className="mt-1 text-xs text-[var(--muted)]">上次 {row.last_on} · 预计下次 {row.next_on}</p>
          </div>
          <Button size="sm" variant="accent" onClick={() => edit({ source: row })}>核对并添加</Button>
        </div>
      ))}
    </>
  )
}

export function Subscriptions({ title = "订阅管理", tabs }: { title?: string; tabs?: ReactNode } = {}) {
  const query = useSubscriptions()
  const [editor, edit] = useState<Editor>()
  return (
    <>
      <PageTopBar title={title}>
        <Button variant="primary" onClick={() => edit({})}><Plus size={16} />添加订阅</Button>
      </PageTopBar>
      {tabs}
      {query.error || !query.data ? <LoadState query={query} /> : (() => {
        const { items, today } = query.data
        const { sorted, annual, monthly, count, upcomingThisMonth } = subscriptionSummary(items, today)
        return (
          <BentoGrid>
            <BentoCard span={7} title="我的订阅">
              {!items.length && <EmptyState icon={CalendarDays} title="还没有续费提醒" description="手动添加订阅，或核对历史账单中识别出的规律扣款。" />}
              {count > 0 && (
                <div
                  role="region"
                  aria-label="订阅支出概览"
                  className="mb-1 grid grid-cols-3 gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 break-all max-sm:grid-cols-2"
                >
                  <div>
                    <p className="mb-1 text-xs text-[var(--muted)]">折合月均</p>
                    <MoneyText value={monthly} big className="text-xl" />
                  </div>
                  <div>
                    <p className="mb-1 text-xs text-[var(--muted)]">折合年付</p>
                    <MoneyText value={annual} big className="text-xl" />
                  </div>
                  <div className="flex flex-col justify-center gap-1 border-l border-[var(--edge)] pl-3 text-xs text-[var(--ink-secondary)] max-sm:col-span-2 max-sm:flex-row max-sm:justify-start max-sm:gap-3 max-sm:border-t max-sm:border-l-0 max-sm:pt-2 max-sm:pl-0">
                    <span>活跃订阅 <strong className="font-semibold tabular-nums text-[var(--ink)]">{count}</strong> 项</span>
                    <span>本月待续费 <strong className="font-semibold tabular-nums text-[var(--ink)]">{upcomingThisMonth}</strong> 笔</span>
                  </div>
                </div>
              )}
              {sorted.map((sub) => <SubscriptionRow key={sub.id} sub={sub} today={today} edit={() => edit({ source: sub })} />)}
            </BentoCard>
            <BentoCard span={5} title="可能的订阅"><Suggestions edit={edit} /></BentoCard>
          </BentoGrid>
        )
      })()}
      {editor && <SubscriptionEditor {...editor} close={() => edit(undefined)} />}
    </>
  )
}
