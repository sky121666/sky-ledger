import { Track } from "./Track"
import { MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { Monthly } from "./api"

export function Report({ report }: { report: Monthly }) {
  const { current, previous, last_year: last, categories, limit_cents: limit } = report
  const expense = current.expense_cents
  const variable = expense - report.fixed_cents
  const comparable = variable >= 0 && report.fixed_cents >= 0 && expense > 0
  const min = Math.min(0, expense, previous.expense_cents, last.expense_cents)
  const span = Math.max(0, expense, previous.expense_cents, last.expense_cents) - min || 1
  const maxChange = categories.reduce((max, row) => Math.max(max, Math.abs(row.change_cents)), 1)
  return (
    <>
      <p className="text-xs text-[var(--muted)]">{current.start_on} 至 {current.end_on} · {current.tx_count} 笔交易 · {current.refund_count} 笔退款</p>
      <div className="my-4 flex flex-wrap gap-x-7 gap-y-3">
        {([
          ["收支结余", current.balance_cents, false, current.balance_cents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"],
          ["收入", current.income_cents, current.income_cents > 0, current.income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"],
          ["净支出", current.expense_cents > 0 ? -current.expense_cents : current.expense_cents, false, current.expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"],
        ] as const).map(([label, amount, signed, color]) => (
          <div key={label} className="min-w-0">
            <p className="mb-1 text-[12.5px] text-[var(--muted)]">{label}</p>
            <MoneyText value={amount} signed={signed} className={`text-xl break-all ${color}`} />
          </div>
        ))}
      </div>
      <div className="mb-4 grid gap-3 text-[13px] break-all">
        {!current.tx_count && !current.refund_count && <p>本月还没有可统计的流水。</p>}
        <div>
          {limit > 0 ? expense > limit
            ? <>本月超出总预算 <MoneyText value={expense - limit} />。</>
            : <>本月总预算还剩 <MoneyText value={limit - Math.max(0, expense)} />。</>
            : "本月未设总预算。"}
          {limit > 0 && <Track to={expense / limit} />}
        </div>
        <div>
          <div className="flex flex-wrap justify-between gap-1">
            <span>固定开销 · {report.fixed_count} 笔 <MoneyText value={report.fixed_cents} /></span>
            <span>变动开销{variable === expense ? " · 同净支出" : <> <MoneyText value={variable} /></>}</span>
          </div>
          <Track stacked={comparable} to={comparable ? report.fixed_cents / expense : 0} />
        </div>
        {([["本期净支出", current], ["环比", previous], ["同比", last]] as const).map(([label, period]) => (
          <div key={label}>
            <div className="flex flex-wrap justify-between gap-1 text-[var(--muted)]">
              <span>{label}{period !== current && ` · 对比 ${period.start_on} 至 ${period.end_on}`}</span>
              {period !== current && (period.tx_count + period.refund_count
                ? <span>支出变化 <MoneyText value={expense - period.expense_cents} signed /></span> : "无同期流水")}
            </div>
            <Track from={-min / span} to={(period.expense_cents - min) / span} muted={period !== current} />
          </div>
        ))}
      </div>
      {!!categories.length && (
        <div className="mt-3 max-h-60 overflow-y-auto text-[13px]">
          <div className="grid grid-cols-3 gap-2 text-xs text-[var(--muted)]">
            <span>支出分类</span><span className="text-right">本期净额</span><span className="text-right">环比变化</span>
          </div>
          {categories.map((row) => (
            <div className="py-2.5" key={row.category_id ?? 0}>
              <div className="grid grid-cols-3 gap-2 break-all">
                <span>{row.name}</span>
                <MoneyText value={row.expense_cents} className="text-right" />
                <MoneyText value={row.change_cents} signed className="text-right" />
              </div>
              <Track from={0.5} to={0.5 + row.change_cents / (2 * maxChange)} marker={0.5} />
              {row.limit_cents > 0 && row.expense_cents > row.limit_cents &&
                <Badge tone="warn" className="mt-1.5">超分类预算 <MoneyText value={row.expense_cents - row.limit_cents} /></Badge>}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
