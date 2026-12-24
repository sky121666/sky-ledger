import { daysUntil } from "./estimates"
import { useState, type ReactNode } from "react"
import { Pencil, PiggyBank, Plus } from "lucide-react"
import { todayISO } from "@/core"
import { BentoCard, BentoGrid, MoneyText, PageTopBar } from "@/components/bento"
import { Button, DatePicker, EmptyState, Field, Input, useConfirm } from "@/components/ui"
import { readAmount, usePlanQuery, usePlanWrite, type Goal } from "./api"
import { Amount, LoadState, PlanForm } from "./PlanForm"

type Editor = { kind: "goal"; goal?: Goal } | { kind: "entry"; goal: Goal }

function GoalEditor({ editor, close }: { editor: Editor; close: () => void }) {
  const { goal } = editor
  const [date, setDate] = useState(editor.kind === "entry" ? todayISO() : goal?.due_on ?? "")
  if (editor.kind === "entry") {
    const { goal } = editor
    return (
      <PlanForm title="记录存入" close={close} build={(form, key) => {
        const amount = readAmount(form)
        if (amount > goal.target_cents - goal.saved_cents) throw Error("存入金额超过目标剩余金额")
        return {
          path: `goals/${goal.id}/entries`,
          body: { client_key: key, version: goal.version, amount_cents: amount, occurred_on: date, note: form.get("note") },
        }
      }}>
        <p className="break-all">{goal.name} · 还差 <MoneyText value={goal.target_cents - goal.saved_cents} /></p>
        <Amount label="存入金额（元）" />
        <Field label="存入日期"><DatePicker ariaLabel="存入日期" value={date} onChange={setDate} /></Field>
        <Field label="备注（选填）"><Input name="note" maxLength={120} /></Field>
        <p className="text-xs text-[var(--muted)]">只更新目标进度，不会生成交易或改变账户余额。</p>
      </PlanForm>
    )
  }
  return (
    <PlanForm title={goal ? "编辑目标" : "新建储蓄目标"} close={close} build={(form, key) => ({
      path: goal ? `goals/${goal.id}` : "goals",
      method: goal ? "PUT" : "POST",
      body: {
        ...goal ? { version: goal.version } : { client_key: key },
        name: form.get("name"), target_cents: readAmount(form), due_on: date,
      },
    })}>
      <Field label="目标名称"><Input name="name" required maxLength={60} defaultValue={goal?.name} placeholder="例如，应急金" /></Field>
      <Amount label="目标金额（元）" value={goal?.target_cents} />
      <Field label="目标日期（选填）"><DatePicker ariaLabel="目标日期" value={date} onChange={setDate} allowClear /></Field>
    </PlanForm>
  )
}

function GoalCard({ goal, edit }: { goal: Goal; edit: (editor: Editor) => void }) {
  const { busy, error, submit } = usePlanWrite()
  const confirm = useConfirm()
  const days = goal.due_on ? daysUntil(todayISO(), goal.due_on) : null
  const percent = goal.completed ? 100 : Math.min(99, Math.floor(goal.saved_cents / goal.target_cents * 100))
  async function revoke(id: number) {
    if (!await confirm({ title: "撤回这次存入？", description: "这笔金额将从目标进度中扣除，账户余额不变。", confirmLabel: "撤回", destructive: true })) return
    await submit(() => ({ path: `goals/${goal.id}/revoke`, body: { version: goal.version, entry_id: id } }))
  }
  return (
    <BentoCard title={<span className="break-all">{goal.name}</span>} span={6} action={
      <Button variant="icon" size="icon" aria-label="编辑目标" onClick={() => edit({ kind: "goal", goal })}><Pencil size={15} /></Button>
    }>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MoneyText value={goal.saved_cents} big className="break-all" />
        <span className="text-sm text-[var(--accent-ink)]">{goal.completed ? "已完成" : `${percent}%`}</span>
      </div>
      <div className="my-3 h-2 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]" role="progressbar"
        aria-label={goal.name} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-[var(--radius-chip)] bg-[var(--accent)]" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--muted)]">
        <span>目标 <MoneyText value={goal.target_cents} /> {goal.due_on && ` · ${goal.due_on}`}</span>
        {!goal.completed && <Button variant="accent" size="sm" onClick={() => edit({ kind: "entry", goal })}>记录存入</Button>}
      </div>
      {!goal.completed && days !== null && <p className="mt-2 text-xs break-all text-[var(--muted)]">
        {days > 0 ? <>剩余 {days} 天 · 每月需存 <MoneyText value={Math.ceil((goal.target_cents - goal.saved_cents) / Math.max(1, days / 30))} /></>
          : <>{days === 0 ? "今天到期" : `已逾期 ${-days} 天`} · 还差 <MoneyText value={goal.target_cents - goal.saved_cents} /></>}
      </p>}
      {goal.entries.length > 0 && <details className="mt-4 text-[13px]">
        <summary className="cursor-pointer">存入记录（{goal.entries.length}）</summary>
        {goal.entries.map((entry) => (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-2" key={entry.id}>
            <span className="break-all">{entry.occurred_on} {entry.note}</span>
            <span className="flex items-center gap-2">
              <MoneyText value={entry.amount_cents} className={entry.revoked ? "line-through opacity-60" : ""} />
              {entry.revoked ? "已撤回" : <Button size="sm" variant="ghost" disabled={busy} onClick={() => revoke(entry.id)}>撤回</Button>}
            </span>
          </div>
        ))}
      </details>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </BentoCard>
  )
}

export function Goals({ notice }: { notice?: ReactNode } = {}) {
  const query = usePlanQuery<{ items: Goal[] }>("goals")
  const [editor, edit] = useState<Editor>()
  return (
    <>
      <PageTopBar title="储蓄目标">
        <Button variant="primary" onClick={() => edit({ kind: "goal" })}><Plus size={16} />新建目标</Button>
      </PageTopBar>
      {notice}
      {query.error || !query.data ? <LoadState query={query} /> : (
        <>
          {!query.data.items.length && <EmptyState icon={PiggyBank} title="还没有储蓄目标" description="设置想存下的金额，每存入一笔就能看到离目标还有多远。" />}
          <BentoGrid>{query.data.items.map((g) => <GoalCard key={g.id} goal={g} edit={edit} />)}</BentoGrid>
        </>
      )}
      {editor && <GoalEditor editor={editor} close={() => edit(undefined)} />}
    </>
  )
}
