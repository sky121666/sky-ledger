import { useState } from "react"
import { MoneyText } from "@/components/bento"
import { Badge, Button, Card, CardTitle, useConfirm } from "@/components/ui"
import { formatMoney, useApp } from "@/core"
import { modes, type Member, type Plan, type Receipt, type Writer } from "./api"
import { ReceiveDialog } from "./ReceiveDialog"

function Meter({ received, expected }: { received: number; expected: number }) {
  const percent = received / expected * 100
  return <div role="progressbar" aria-label="收款进度" aria-valuenow={Math.floor(percent)}
    className="h-2 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
    <div className="h-full rounded-[var(--radius-chip)] bg-[var(--accent)]" style={{ width: percent + "%" }} />
  </div>
}

export function ShareProgress({ plan, excluded, writer, edit, refresh }: {
  plan: Plan; excluded: boolean; writer: Writer; edit: () => void; refresh: () => void
}) {
  const [member, setMember] = useState<Member>()
  const ask = useConfirm()
  const { prefs } = useApp()
  async function cancel() {
    if (await ask({
      title: "取消计划？",
      description: "停止跟踪待收金额。已入账的回款仍保留为原支出的关联退款，账户余额不变。",
      confirmLabel: "确认取消计划", cancelLabel: "保留计划", destructive: true,
    })) await writer.submit({ action: "cancel" })
  }
  async function reverse(row: Receipt) {
    const amount = prefs.hide_amounts ? "" : formatMoney(row.amount_cents)
    if (await ask({
      title: "撤销这笔回款？",
      description: `将撤销 ${row.occurred_on} 来自${row.name}的回款${amount}，冲回${row.account_name}的余额变动，恢复相应待收金额。`,
      confirmLabel: "确认撤销回款", destructive: true,
    })) await writer.submit({ action: "reverse", data: { refund_id: row.refund_id } })
  }
  function close() { setMember(undefined); writer.clear() }
  return <div className="grid min-w-0 gap-4">
    <Card className="gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{modes[plan.mode]}进度</CardTitle>
        <Badge tone={plan.remaining_cents ? "neutral" : "accent"}>
          {!plan.remaining_cents ? "已结清" : plan.received_cents ? "部分到账" : "待收款"}
        </Badge>
      </div>
      <div className="grid gap-2">
        <span className="text-sm text-[var(--muted)]">剩余待收</span>
        <MoneyText value={plan.remaining_cents} className="break-all" big />
        <Meter received={plan.received_cents} expected={plan.expected_cents} />
        <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--muted)]">
          <span>已收 <MoneyText value={plan.received_cents} /></span>
          <span>应收 <MoneyText value={plan.expected_cents} /></span>
        </div>
      </div>
      <div className="break-all">
        {plan.participants.map((p) => <div key={p.name} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 flex-[1_1_11rem]">
            <div className="break-all text-sm font-medium">{p.name}</div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
              <span>应收 <MoneyText value={p.amount_cents} /></span>
              <span>已收 <MoneyText value={p.received_cents} /></span>
              <span>待收 <MoneyText value={p.remaining_cents} /></span>
            </div>
            <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
              {!prefs.hide_amounts && p.amount_cents > 0 && <div className="h-full bg-[var(--accent)]"
                style={{ width: `${100 * p.received_cents / p.amount_cents}%` }} />}
            </div>
          </div>
          {p.remaining_cents ? <Button variant="accent" disabled={writer.busy} aria-label={`记录${p.name}的回款`}
            onClick={() => { writer.clear(); setMember(p) }}>记录回款</Button> : <Badge tone="accent">已收齐</Badge>}
        </div>)}
      </div>
      {!member && writer.error && <div role="alert" className="text-sm text-[var(--danger)]">{writer.error}</div>}
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="ghost" disabled={writer.busy} onClick={cancel}>取消计划</Button>
        <Button disabled={writer.busy} onClick={edit}>修改计划</Button>
      </div>
    </Card>
    {plan.receipts.length > 0 && <Card className="gap-3">
      <CardTitle>到账记录 · {plan.receipts.length} 笔</CardTitle>
      {plan.receipts.map((row) => <div key={row.refund_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="min-w-0 flex-1 break-all">
          <span>{row.name} · {row.account_name}</span>
          <div className="text-xs text-[var(--muted)]">{row.occurred_on} · 流水 #{row.refund_id}</div>
        </div>
        <MoneyText value={row.amount_cents} />
        <Button variant="ghost" size="sm" disabled={writer.busy} aria-label={`撤销回款 #${row.refund_id}`}
          onClick={() => reverse(row)}>撤销</Button>
      </div>)}
    </Card>}
    {member && <ReceiveDialog member={member} excluded={excluded} writer={writer} close={close}
      refresh={() => { close(); refresh() }} />}
  </div>
}
