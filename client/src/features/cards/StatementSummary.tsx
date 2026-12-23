import { useState, type ComponentType } from "react"
import { Link } from "react-router-dom"
import { ArrowRightLeft, CalendarDays } from "lucide-react"
import { decimal, useApp } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import type { Account, Transaction } from "@/types/api"
import { StatementVisuals } from "./StatementVisuals"
import type { Statement } from "./api"

export type RepaymentProps = {
  RepaymentEditor: ComponentType<{ close: () => void; initial: Partial<Transaction> }>
}

function Reminder({ bill }: { bill: Statement }) {
  const days = bill.days_until_due
  if (!bill.remaining_cents) return <Badge tone="accent">{bill.billed_cents ? "本期已结清" : "本期无需还款"}</Badge>
  if (days < 0) return <Badge tone={bill.minimum_remaining_cents ? "danger" : "warn"}>已过还款日 {-days} 天</Badge>
  return <Badge tone={days <= 3 ? "warn" : "neutral"}>{days ? "距还款日 " + days + " 天" : "今天还款"}</Badge>
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0">
      <dt className="mb-1 text-[12.5px] text-[var(--muted)]">{label}</dt>
      <dd className="break-all text-[15px]"><MoneyText value={value} /></dd>
    </div>
  )
}

export function StatementSummary({ bill, account, source, historical, blocked, RepaymentEditor }: RepaymentProps & {
  bill: Statement
  account: Account
  source?: Account
  historical: boolean
  blocked: boolean
}) {
  const [repay, setRepay] = useState<number>()
  const hidden = useApp().prefs.hide_amounts
  const settings = bill.settings
  const manual = settings.manual_minimum_cents != null
  const target = bill.remaining_cents || bill.unbilled_cents
  const amount = Math.min(account.balance_cents, target)
  const minimum = bill.minimum_remaining_cents
  const accountLink = "/accounts?account_id=" + account.id

  return (
    <BentoCard span={5} title="本期剩余应还" action={historical ? <Badge>历史估算</Badge> : <Reminder bill={bill} />}>
      <MoneyText value={bill.remaining_cents} big className="break-all" />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums text-[var(--muted)]">
        <span className="flex items-center gap-1"><CalendarDays size={15} />还款日 {bill.due_on}</span>
        <span>截至 {bill.as_of}</span>
      </div>
      {!settings.version && <p className="mt-3 text-[13px] text-[var(--warn)]">当前按默认规则估算，请在账单设置中核对日期和最低还款规则。</p>}
      <StatementVisuals bill={bill} hidden={hidden} />
      <p className="mt-4 text-xs font-medium text-[var(--ink-secondary)]">已出账 − 已还 − 抵扣 = 剩余应还</p>
      <dl className="mt-2 mb-4 grid grid-cols-2 gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3">
        <Metric label="已出账" value={bill.billed_cents} />
        <Metric label="未出账" value={bill.unbilled_cents} />
        <Metric label="出账后已还" value={bill.paid_cents} />
        <Metric label="退款等抵扣" value={bill.offset_cents} />
        <Metric label={manual ? "本期最低额（手填）" : "最低还款额（估算）"} value={bill.minimum_cents} />
        <Metric label="最低还需还" value={minimum} />
        <Metric label="总欠款" value={bill.debt_cents} />
        <Metric label="可用额度" value={bill.available_cents} />
      </dl>
      {!historical && (
        <div className="grid gap-3 text-[13px]">
          {account.balance_cents !== bill.debt_cents && (
            <p className="leading-relaxed text-[var(--warn)]">
              账户欠款 <MoneyText value={account.balance_cents} /> 与估算不同，请核对期初欠款、未来流水和同步状态。
              {target > account.balance_cents && (account.balance_cents > 0 ? "转账最多按账户欠款预填。" : "账户暂时没有可偿还的欠款。")}
              {settings.opening_cents !== account.initial_balance_cents && "如已用账户校准补录期初差额，请将账单期初恢复为账户初始欠款，避免重复计算。"}
            </p>
          )}
          {target > 0 && (source ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" className="flex-1" disabled={blocked || amount <= 0} onClick={() => setRepay(amount)}>
                <ArrowRightLeft size={15} />{bill.remaining_cents ? "转账还款" : "提前还款"}
              </Button>
              {!hidden && minimum > 0 && minimum < amount && (
                <Button variant="soft" disabled={blocked} onClick={() => setRepay(minimum)}>还最低额</Button>
              )}
            </div>
          ) : <Link to="/accounts" className="text-[var(--accent-ink)]">先添加还款用的银行、现金等账户</Link>)}
          <Link className="text-[var(--accent-ink)]" to={accountLink}>核对账户与信用额度</Link>
        </div>
      )}
      <div className="mt-4 text-[12.5px] leading-relaxed text-[var(--muted)]">
        <p>每月 {settings.statement_day} 日出账，{settings.due_day} 日还款。</p>
        <details className="mt-2">
          <summary className="cursor-pointer font-medium text-[var(--ink-secondary)]">账单怎么算</summary>
          <div className="mt-2 grid gap-2">
            <p>按已同步流水估算，以银行账单为准。期初欠款 <MoneyText value={settings.opening_cents} /> 替代账户初始余额，叠加之前的流水形成上期结转。账单日当天计入本期，短月取月末，下月恢复原日。还款日取出账后首个约定日。</p>
            <p>消费和转出增加欠款，入账冲减欠款。出账后转入先还本期，其他入账先抵本期，本卡未出账消费的关联退款只抵未出账。调账、分期和借贷按账户实际变动计算。</p>
            <p>最低额按已出账的 {decimal(settings.minimum_bps)}% 向上取分，保底 <MoneyText value={settings.minimum_floor_cents} />。本期手填值优先，最多取已出账金额，再扣除已还和抵扣。</p>
            <p>可用额度按信用额度 <MoneyText value={account.credit_limit_cents} /> 减总欠款估算，最低为零。历史账单按当前设置和现有流水重算。</p>
          </div>
        </details>
      </div>
      {repay !== undefined && source && (
        <RepaymentEditor close={() => setRepay(undefined)} initial={{
          type: "transfer", account_id: source.id, to_account_id: account.id, occurred_on: bill.as_of,
          ...(hidden ? {} : { amount_cents: repay }), remark: "还款 " + account.name,
        }} />
      )}
    </BentoCard>
  )
}
