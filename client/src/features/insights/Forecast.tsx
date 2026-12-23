import { Track } from "./Track"
import { MoneyText } from "@/components/bento"
import type { CashFlow } from "./api"

const names = { posted: "已记", recurring: "周期", subscription: "订阅", installment: "分期" }

export function Forecast({ data }: { data: CashFlow }) {
  const { opening_cents: opening, projected_cents: end, low_cents: low, high_cents: high } = data
  const scheduled = opening + data.scheduled_cents
  const min = Math.min(0, opening, scheduled, end)
  const span = Math.max(0, opening, scheduled, end) - min || 1
  const position = (value: number) => (value - min) / span
  return (
    <>
      <p className="text-xs text-[var(--muted)]">{data.today} 至 {data.end_on} · 预计月底可用余额</p>
      <MoneyText value={data.projected_cents} big className="my-3 break-all" />
      {data.history_months > 1 ?
        <div>
          <Track to={0} marker={high > low ? (end - low) / (high - low) : 0.5} />
          <p className="text-[13px] break-all">估计范围 <MoneyText value={data.low_cents} /> 至 <MoneyText value={data.high_cents} /></p>
        </div> :
        <p className="text-[13px] text-[var(--muted)]">{data.history_months ? "仅有一个月样本，暂不估算区间。" : "缺少日常支出样本，仅按已知计划预测。"}</p>}
      <dl className="my-4 grid gap-2 text-[13px]">
        {([["当前余额", opening, 0, opening], ["已记及计划净额", data.scheduled_cents, opening, scheduled],
          [`预计余下 ${data.days_left} 天日常支出`, -data.variable_cents, scheduled, end],
          ["月底余额", end, 0, end]] as const).map(([label, amount, from, to], i) => (
          <div className="grid grid-cols-2 gap-x-1 break-all" key={label}>
            <dt>{label}</dt>
            <dd className="text-right">
              <MoneyText value={amount} signed={i === 1 || i === 2} />
              <Track from={position(from)} to={position(to)} marker={position(0)} />
            </dd>
          </div>
        ))}
      </dl>
      {data.items.length ? (
        <ul className="max-h-64 overflow-y-auto">
          {data.items.map((row, i) => (
            <li className="relative flex flex-wrap items-center justify-between gap-1 py-2.5 pl-5 text-[13px] break-all before:absolute before:inset-y-0 before:left-1 before:w-px before:bg-[var(--slot-hover)] first:before:top-5 last:before:bottom-[calc(100%-1.25rem)]" key={i}>
              <span aria-hidden className="absolute top-4 left-0 size-2 rounded-full bg-[var(--accent)]" />
              <span>{row.due_on < data.today ? `逾期 ${row.due_on}` : row.due_on.slice(5)} · {names[row.source]} · {row.name}</span>
              <MoneyText value={row.delta_cents} signed />
            </li>
          ))}
        </ul>
      ) : <p className="text-sm">月底前暂无已知收支计划。</p>}
      {!!(data.merged_count || data.posted_count) &&
        <p className="mt-3 text-xs text-[var(--muted)]">已合并 {data.merged_count} 项重复订阅，跳过 {data.posted_count} 笔已记计划。</p>}
    </>
  )
}
