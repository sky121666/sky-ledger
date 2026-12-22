import { MoneyText } from "@/components/bento"
import type { CashFlow } from "./api"

const names = { posted: "已记", recurring: "周期", subscription: "订阅", installment: "分期" }

export function Forecast({ data }: { data: CashFlow }) {
  return (
    <>
      <p className="text-xs text-[var(--muted)]">{data.today} 至 {data.end_on} · 预计月底可用余额</p>
      <MoneyText value={data.projected_cents} big className="my-3 break-all" />
      {data.history_months > 1 ?
        <p className="text-[13px] break-all">估计范围 <MoneyText value={data.low_cents} /> 至 <MoneyText value={data.high_cents} /></p> :
        <p className="text-[13px] text-[var(--muted)]">{data.history_months ? "仅有一个月样本，暂不估算区间。" : "缺少日常支出样本，仅按已知计划预测。"}</p>}
      <dl className="my-3 rounded-xl bg-[var(--slot)] p-3 text-[13px]">
        {([["当前余额", data.opening_cents], ["已记及计划净额", data.scheduled_cents],
          [`预计余下 ${data.days_left} 天日常支出`, -data.variable_cents]] as const).map(([label, amount]) => (
          <div className="flex flex-wrap justify-between gap-1 py-1" key={label}>
            <dt>{label}</dt><dd className="break-all"><MoneyText value={amount} signed={label !== "当前余额"} /></dd>
          </div>
        ))}
      </dl>
      {data.items.length ? (
        <ul className="max-h-64 overflow-y-auto">
          {data.items.map((row, i) => (
            <li className="flex flex-wrap items-center justify-between gap-1 border-b border-[var(--edge)] py-2.5 text-[13px] break-all last:border-0" key={i}>
              <span>{row.due_on < data.today ? `逾期 ${row.due_on}` : row.due_on.slice(5)} · {names[row.source]} · {row.name}</span>
              <MoneyText value={row.delta_cents} signed />
            </li>
          ))}
        </ul>
      ) : <p className="text-sm">月底前暂无已知收支计划。</p>}
      <div className="mt-3 space-y-1 text-xs leading-5 text-[var(--muted)]">
        {!!(data.merged_count || data.posted_count) &&
          <p>已合并 {data.merged_count} 项重复订阅，跳过 {data.posted_count} 笔已记计划。</p>}
        <p>按未归档的现金、银行、钱包账户估算。计入已记未来流水、启用的周期、订阅和分期当前应还额，含逾期。</p>
        <p>取此前三个完整月中有日常支出的 {data.history_months} 个月，按扣除固定开销后的日均净支出估算，以各月日均高低值计算范围。临时收支和计划变动可能使实际余额超出范围。</p>
      </div>
    </>
  )
}
