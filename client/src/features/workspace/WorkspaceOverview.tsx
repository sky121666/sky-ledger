import { Link } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { todayISO } from "@/core"
import type { WidgetsBundle } from "@/types/api"

export function WorkspaceOverview({ data }: { data: WidgetsBundle }) {
  const today = todayISO()
  const budget = data.budget
  const unset = !budget || budget.status === "unset"
  const over = !unset && budget.remaining_cents < 0
  const linkStyle = "flex min-w-0 flex-col gap-1 rounded-xl px-3 py-2.5 text-[var(--ink)] no-underline transition-colors hover:bg-[var(--slot)]"
  const labelStyle = "flex items-center gap-1 text-[12.5px] font-medium text-[var(--muted)]"
  const moneyStyle = "text-[clamp(18px,4.7vw,26px)] leading-tight font-bold wrap-anywhere"

  return (
    <section aria-label="今日概览" className="grid grid-cols-2 rounded-[18px] border border-[var(--edge)] bg-[var(--card)] p-1 shadow-[var(--shadow-card)]">
      <Link to={`/ledger?start=${today}&end=${today}`} className={linkStyle}>
        <span className={labelStyle}>今天花费 <ArrowUpRight size={13} /></span>
        <MoneyText value={data.today_expense_cents} className={moneyStyle} />
      </Link>
      <Link to={`/budgets?month=${data.month}`} className={linkStyle}>
        <span className={labelStyle}>{over ? "本月已超支" : "本月剩余预算"} <ArrowUpRight size={13} /></span>
        {unset ? (
          <span className="text-[15px] font-semibold text-[var(--accent-ink)]">尚未设置</span>
        ) : (
          <MoneyText value={Math.abs(budget.remaining_cents)} className={over ? `${moneyStyle} text-[var(--danger)]` : moneyStyle} />
        )}
      </Link>
    </section>
  )
}
