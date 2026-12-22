import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { BentoCard, MoneyText, Pager } from "@/components/bento"
import { EmptyState, SegmentedControl } from "@/components/ui"
import { itemKinds, type Statement } from "./api"

const tabs = { billed: "本期账单", after: "出账后" }
const size = 10

export function StatementItems({ bill }: { bill: Statement }) {
  const [tab, setTab] = useState<keyof typeof tabs>("billed")
  const [requested, setPage] = useState(1)
  const closed = tab === "billed"
  const rows = bill.items.filter((r) => (r.occurred_on <= bill.statement_on) === closed)
  const page = Math.max(1, Math.min(requested, Math.ceil(rows.length / size)))
  const start = (page - 1) * size
  const link = "/ledger?account_id=" + bill.account_id + "&start=" + bill.statement_start + "&end=" + bill.as_of
  return (
    <BentoCard span={7} title="账单明细" action={
      <Link to={link} className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-ink)]">
        核对流水<ArrowUpRight size={15} />
      </Link>
    }>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl value={tab} items={tabs} onChange={(v) => { setTab(v); setPage(1) }} />
        <span className="text-xs text-[var(--muted)]">共 {rows.length} 笔 · 正数增加欠款</span>
      </div>
      {closed ? (
        <div className="mt-4 flex flex-wrap justify-between gap-2 rounded-xl bg-[var(--slot)] px-3 py-2.5 text-[13px]">
          <span>上期结转（含期初）</span>
          <MoneyText value={bill.carry_cents} />
        </div>
      ) : (
        <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
          {bill.as_of === bill.statement_on ? "账单日当天的流水已计入本期。" : "这里列出出账次日至 " + bill.as_of + " 的还款、抵扣和新增欠款。"}
          下一账单日为 {bill.next_statement_on}。
        </p>
      )}
      {!rows.length && <EmptyState size="card" title={closed ? "本期没有新流水" : "出账后暂无流水"} />}
      {rows.slice(start, start + size).map((item, index) => (
        <div key={item.transaction_id ?? "log-" + index}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-3 last:border-b-0">
          <div className="min-w-0 flex-1 basis-32">
            <div className="text-sm font-medium [overflow-wrap:anywhere]">
              {itemKinds[item.kind]}{item.remark && <span className="font-normal"> · {item.remark}</span>}
            </div>
            <div className="mt-1 text-xs tabular-nums text-[var(--muted)] [overflow-wrap:anywhere]">
              {item.occurred_on}{item.transaction_id && " · #" + item.transaction_id}
              {item.refund_of_id && " · 原交易 #" + item.refund_of_id}
            </div>
          </div>
          <div className="min-w-0 break-all text-right text-sm">
            <MoneyText signed value={item.delta_cents} />
            {!closed && item.delta_cents < 0 && (
              <div className="mt-1 text-xs text-[var(--muted)]">
                {item.applied_cents > 0 && <div>抵本期 <MoneyText value={item.applied_cents} /></div>}
                {-item.delta_cents > item.applied_cents && (
                  <div>抵未出账 <MoneyText value={-item.delta_cents - item.applied_cents} /></div>
                )}
              </div>
            )}
          </div>
        </div>
      ))}
      <Pager page={page} total={rows.length} size={size} onChange={setPage} />
    </BentoCard>
  )
}
