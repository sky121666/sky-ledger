import { useState } from "react"
import { useData, useItems, month } from "@/core"
import {
  PageTopBar,
  BentoGrid,
  BentoCard,
  BentoAreaChart,
  MoneyText,
  SegmentedSwitch,
  Ranking,
} from "@/components/bento"
export function Analytics() {
  const [period, set] = useState("month"),
    [date, change] = useState(month()),
    [type, select] = useState("expense")
  const yearly = period === "year",
    query = "?period=" + period + "&value=" + (yearly ? date.slice(0, 4) : date)
  const summary = useData("analytics/overview" + query),
    rows = useItems("analytics/trend" + query),
    cats = useItems("analytics/categories" + query + "&type=" + type)
  return (
    <>
      <PageTopBar title="统计">
        <SegmentedSwitch value={period} onChange={set} items={{ month: "月度", year: "年度" }} />
        {yearly ? (
          <select value={date.slice(0, 4)} onChange={(e) => change(e.target.value + date.slice(4))}>
            {Array.from({ length: 101 }, (_, i) => new Date().getFullYear() + 1 - i).map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        ) : (
          <input type="month" value={date} onChange={(e) => change(e.target.value || month())} />
        )}
      </PageTopBar>
      <BentoGrid>
        <BentoCard title="结余">
          <MoneyText big value={summary.balance_cents} />
          <p>
            共 {summary.tx_count} 笔 · 储蓄率 {(summary.savings_rate_bps || 0) / 100}%
          </p>
        </BentoCard>
        <BentoCard span={7} title="收支趋势">
          {["expense", "income"].map((k) => (
            <div key={k}>
              <p>
                {k === "expense" ? "支出" : "收入"} <MoneyText value={summary[k + "_cents"]} />
              </p>
              <BentoAreaChart rows={rows} field={k + "_cents"} />
            </div>
          ))}
        </BentoCard>
        <BentoCard
          span={5}
          title="分类排行"
          action={<SegmentedSwitch items={{ expense: "支出", income: "收入" }} value={type} onChange={select} />}
        >
          <Ranking rows={cats} />
        </BentoCard>
      </BentoGrid>
    </>
  )
}
