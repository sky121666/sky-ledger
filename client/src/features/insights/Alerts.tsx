import { Track } from "./Track"
import { Link } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { InsightAlert, Monthly } from "./api"

const titles = { duplicate: "疑似重复扣款", price_rise: "订阅可能涨价", large: "异常大额支出" }

function Evidence({ alert }: { alert: InsightAlert }) {
  const { transaction: tx, reference_id: id, kind } = alert
  const ref = alert.reference_cents
  const max = Math.max(tx.amount_cents, ref, 1)
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3">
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
      <div className="flex w-full items-center gap-2 text-xs text-[var(--muted)]">
        实付 / 基准
        <div className="flex-1"><Track to={tx.amount_cents / max} marker={ref / max} /></div>
        {ref > 0 && <span className="tabular-nums">{(tx.amount_cents / ref).toFixed(1)}×</span>}
      </div>
    </li>
  )
}

export function Alerts({ report }: { report: Monthly }) {
  return (
    <BentoCard title={`${report.current.start_on.slice(0, 7)} 消费异常`} action={<span className="text-xs text-[var(--muted)]">{report.alert_count} 条提示</span>}>
      {report.alerts.length ? (
        <ul className="max-h-96 overflow-y-auto">
          {report.alerts.map((alert) => <Evidence key={`${alert.kind}-${alert.transaction.id}`} alert={alert} />)}
        </ul>
      ) : <p className="text-sm">本期未发现符合规则的异常消费。</p>}
      {report.alert_count > report.alerts.length && <p className="text-xs text-[var(--muted)]">仅显示最近 50 条。</p>}
    </BentoCard>
  )
}
