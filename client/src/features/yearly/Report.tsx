import { BayerDitherBackdrop } from "@/components/bento"
import { Card, CardTitle } from "@/components/ui"
import { cn, formatMoney } from "@/core"
import type { Breakdown, YearReport, YearTotals } from "./api"
import { MonthlyTrend } from "./MonthlyTrend"

const metrics = [
  ["balance_cents", "净额"],
  ["income_cents", "总收入"],
  ["expense_cents", "总支出"],
] as const

const note = "仅统计已同步的收支，不含转账和不计入统计的交易。退款按到账月冲减原分类支出，支出可为负。拆分后按分类归集，占比按各类正金额合计计算。"

function compare(current: number, previous: number) {
  const delta = current - previous
  if (delta === 0) return "与上年持平"
  if (!Number.isSafeInteger(delta)) return delta > 0 ? "高于上年" : "低于上年"
  return (delta > 0 ? "比上年多 " : "比上年少 ") + formatMoney(Math.abs(delta))
}

function Summary({ current, previous, hidden }: { current: YearTotals; previous: YearTotals; hidden: boolean }) {
  const empty = !current.tx_count && !current.refund_count
  return (
    <Card className="yearly-summary relative overflow-hidden">
      <BayerDitherBackdrop variant="cover" className="yearly-screen absolute inset-0 h-full w-full" />
      <div className="relative z-[1] mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[16px] font-semibold">
          <span className="hidden print:inline">{current.year} 年度报告</span>
          <span className="yearly-screen">{current.year} 年收支</span>
        </h2>
        <p className="text-[13px] text-[var(--muted)]">
          {empty ? "本年暂无计入统计的收支" : `收支 ${current.tx_count} 笔 · 退款 ${current.refund_count} 笔`}
        </p>
      </div>
      <dl className="relative z-[1] grid grid-cols-2 gap-4 md:grid-cols-3">
        {metrics.map(([key, title], index) => {
          const raw = current[key]
          const isIncome = key === "income_cents"
          const isExpense = key === "expense_cents"
          const display = isIncome && raw > 0
            ? `+${formatMoney(raw)}`
            : isExpense && raw > 0
              ? formatMoney(-raw)
              : formatMoney(raw)
          const color = isIncome
            ? (raw > 0 ? "text-[var(--income)]" : "text-[var(--ink)]")
            : isExpense
              ? (raw > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
              : (raw < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")
          return (
            <div key={key} className={cn("min-w-0", !index && "max-md:col-span-2")}>
              <dt className="text-[13px] font-medium text-[var(--ink-secondary)]">{title}</dt>
              <dd className={cn("mt-1 text-[clamp(22px,2.4vw,32px)] font-semibold tracking-tight",
                color, !index ? "max-md:text-[30px]" : "max-md:text-[clamp(17px,5.25vw,22px)]")}>
                {hidden ? "****" : display}
              </dd>
              {!hidden && <dd className="mt-1 text-[12.5px] leading-relaxed text-[var(--muted)]">
                <span className="block">{previous.year} 年 {formatMoney(previous[key])}</span>
                {compare(raw, previous[key])}
              </dd>}
            </div>
          )
        })}
      </dl>
    </Card>
  )
}

function Categories({ title, data, hidden, footer }: { title: string; data: Breakdown; hidden: boolean; footer?: string }) {
  return (
    <Card className={cn("yearly-categories", !data.items.length && "yearly-empty")}>
      <CardTitle>{title}</CardTitle>
      {!data.items.length ? (
        <>
          <p className="mt-3 text-[13px] text-[var(--muted)]">没有非零分类</p>
          {footer && <p className="yearly-note hidden">{footer}</p>}
        </>
      ) : (
        <table aria-label={title} className="mt-2 w-full table-fixed text-right text-[13.5px]">
          <thead className="text-[12px] text-[var(--muted)]">
            <tr>
              <th scope="col" className="py-2 text-left font-medium">分类</th>
              <th scope="col" className="w-[18%] font-medium">占比</th>
              <th scope="col" className="w-[40%] font-medium">金额（元）</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((row) => (
              <tr key={row.category_id ?? "none"} className="border-t border-[var(--edge)]">
                <th scope="row" className="py-2.5 pr-2 text-left font-medium">
                  {row.name}
                  {!hidden && row.percent > 0 && (
                    <div aria-hidden className="yearly-screen mt-1.5 h-1 rounded-full bg-[var(--slot)]">
                      <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${row.percent}%` }} />
                    </div>
                  )}
                </th>
                <td className="text-[12px] text-[var(--muted)]">{hidden || row.amount_cents < 0 ? "—" : row.percent.toFixed(1) + "%"}</td>
                <td className="pl-1 font-semibold">{hidden ? "****" : formatMoney(row.amount_cents, false)}</td>
              </tr>
            ))}
            {footer && <tr className="yearly-note hidden">
              <td colSpan={3} className="text-left"><p>{footer}</p></td>
            </tr>}
          </tbody>
        </table>
      )}
    </Card>
  )
}

export function Report({ report, hidden }: { report: YearReport; hidden: boolean }) {
  return (
    <article lang="zh-CN" data-testid="yearly-report" data-year={report.current.year} aria-label={`${report.current.year} 年度报告`}
      className="yearly-report grid min-w-0 gap-4 tabular-nums max-md:gap-3">
      <Summary current={report.current} previous={report.previous} hidden={hidden} />
      <div className="yearly-content grid min-w-0 items-start gap-4 max-md:gap-3 lg:grid-cols-[1.4fr_1fr]">
        <MonthlyTrend months={report.months} hidden={hidden} />
        <div className="yearly-groups grid min-w-0 gap-4 max-md:gap-3">
          <Categories title="支出分类" data={report.expense_categories} hidden={hidden} />
          <Categories title="收入分类" data={report.income_categories} hidden={hidden} footer={note} />
        </div>
      </div>
      <p className="yearly-screen text-[12.5px] leading-relaxed text-[var(--muted)]">
        {note}
      </p>
    </article>
  )
}
