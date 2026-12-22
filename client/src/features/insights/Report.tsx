import { MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { Monthly } from "./api"

function Comparison({ label, current, previous }: {
  label: string
  current: Monthly["current"]
  previous: Monthly["previous"]
}) {
  const populated = previous.tx_count + previous.refund_count > 0
  return (
    <div className="flex flex-wrap justify-between gap-1 py-1 text-[13px]">
      <span className="text-[var(--muted)]">{label} · 对比 {previous.start_on} 至 {previous.end_on}</span>
      {populated ? <span>支出变化 <MoneyText value={current.expense_cents - previous.expense_cents} signed /></span> : <span>无同期流水</span>}
    </div>
  )
}

export function Report({ report }: { report: Monthly }) {
  const { current, previous, last_year: last, categories, limit_cents: limit } = report
  const driving = categories[0]
  const over = categories.filter((row) => row.limit_cents > 0 && row.expense_cents > row.limit_cents)
  return (
    <>
      <p className="text-xs text-[var(--muted)]">{current.start_on} 至 {current.end_on} · {current.tx_count} 笔交易 · {current.refund_count} 笔退款</p>
      <div className="my-4 flex flex-wrap gap-x-7 gap-y-3">
        {([["收支结余", current.balance_cents], ["收入", current.income_cents], ["净支出", current.expense_cents]] as const).map(([label, amount]) => (
          <div key={label} className="min-w-0">
            <p className="mb-1 text-[12.5px] text-[var(--muted)]">{label}</p>
            <MoneyText value={amount} className="text-xl break-all" />
          </div>
        ))}
      </div>
      <div className="mb-3 rounded-xl bg-[var(--slot)] p-3 text-sm leading-6 break-words">
        {current.tx_count + current.refund_count === 0 ? "本月还没有可统计的流水。" : (
          <>
            {limit > 0 ? current.expense_cents > limit
              ? <>本月超出总预算 <MoneyText value={current.expense_cents - limit} />。</>
              : <>本月总预算还剩 <MoneyText value={limit - Math.max(0, current.expense_cents)} />。</>
              : "本月未设总预算。"}
            {!!over.length && <>有 {over.length} 个分类超支，见下方明细。</>}
            {driving?.change_cents > 0 && previous.tx_count + previous.refund_count > 0 && <>
              「{driving.name}」支出增加最多，比上期多 <MoneyText value={driving.change_cents} />。
            </>}
            <p>识别出 {report.fixed_count} 笔固定开销，扣除关联退款后为 <MoneyText value={report.fixed_cents} />。</p>
          </>
        )}
      </div>
      <Comparison label="环比" current={current} previous={previous} />
      <Comparison label="同比" current={current} previous={last} />
      {!!categories.length && (
        <div className="mt-3 max-h-60 overflow-y-auto text-[13px]">
          <div className="grid grid-cols-3 gap-2 text-xs text-[var(--muted)]">
            <span>支出分类</span><span className="text-right">本期净额</span><span className="text-right">环比变化</span>
          </div>
          {categories.map((row) => (
            <div className="border-b border-[var(--edge)] py-2.5 last:border-0" key={row.category_id ?? 0}>
              <div className="grid grid-cols-3 gap-2 break-all">
                <span>{row.name}</span>
                <MoneyText value={row.expense_cents} className="text-right" />
                <MoneyText value={row.change_cents} signed className="text-right" />
              </div>
              {row.limit_cents > 0 && row.expense_cents > row.limit_cents &&
                <Badge tone="warn" className="mt-1.5">超分类预算 <MoneyText value={row.expense_cents - row.limit_cents} /></Badge>}
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs leading-5 text-[var(--muted)]">按分类拆分和退款净额统计。固定开销按在用订阅同名备注，或在用周期支出的同额同名或同备注估算。</p>
    </>
  )
}
