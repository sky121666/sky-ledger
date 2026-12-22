import { Link } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { InsightAlert, Monthly } from "./api"

const titles = { duplicate: "疑似重复扣款", price_rise: "订阅可能涨价", large: "异常大额支出" }

function Evidence({ alert }: { alert: InsightAlert }) {
  const { transaction: tx, reference_id: id, kind } = alert
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-3 last:border-0">
      <div className="min-w-0 text-[13px] leading-6 break-all">
        <p><Badge tone="warn">{titles[kind]}</Badge> {tx.occurred_on} · {tx.account_name} · {tx.remark || "无备注"}</p>
        <p className="text-[var(--muted)]">
          {kind === "duplicate" ? "同日、同账户、同备注的另一笔扣款也是 "
            : kind === "price_rise" ? (id ? "上一次同名扣款为 " : "订阅设置金额为 ") : "达到前三个月单笔支出中位数的 3 倍或以上，中位数为 "}
          <MoneyText value={alert.reference_cents} />
          {!!id && <Link className="ml-2 text-[var(--accent-ink)]" to={`/tools/history?tx=${id}`}>对照流水 #{id}</Link>}
        </p>
      </div>
      <Link to={`/tools/history?tx=${tx.id}`} className="text-sm break-all">
        <MoneyText value={tx.amount_cents} /> · 查流水 #{tx.id}
      </Link>
    </li>
  )
}

export function Alerts({ report }: { report: Monthly }) {
  return (
    <BentoCard title={`${report.current.start_on.slice(0, 7)} 消费异常`} action={<Badge>{report.alert_count} 条提示</Badge>}>
      {report.alerts.length ? (
        <ul className="max-h-96 overflow-y-auto">
          {report.alerts.map((alert) => <Evidence key={`${alert.kind}-${alert.transaction.id}`} alert={alert} />)}
        </ul>
      ) : <p className="text-sm">本期未发现符合规则的异常消费。</p>}
      <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
        {report.alert_count > report.alerts.length && "仅显示最近 50 条。"}
        {report.sample_count < 5 ? "前三个月不足 5 笔支出，暂不判断大额消费。" : `以此前三个完整月的 ${report.sample_count} 笔支出判断大额消费。`}
        提示仅供核对，未修改任何流水。
      </p>
    </BentoCard>
  )
}
