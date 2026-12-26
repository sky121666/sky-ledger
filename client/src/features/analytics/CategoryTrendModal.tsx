import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { MoneyText, SmoothAreaChart } from "@/components/bento"
import { Button, ResponsiveModal, SegmentedControl } from "@/components/ui"
import type { CategoryRank } from "@/types/api"
import { monthEnd, useCategoryTrend, type AnalyticsFlowType } from "./api"

export function CategoryTrendModal({ row, type, endMonth, onClose }: {
  row: CategoryRank; type: AnalyticsFlowType; endMonth: string; onClose: () => void
}) {
  const navigate = useNavigate()
  const [duration, setDuration] = useState<"6" | "12">("6")
  const months = duration === "6" ? 6 : 12
  const query = useCategoryTrend(row.category_id, type, months, endMonth, true)
  const items = query.data?.items ?? []
  const peak = items.reduce((best, item) => item.amount_cents > best.amount_cents ? item : best, items[0])
  const income = type === "income"
  const rows = items.map(item => ({
    label: item.month.slice(5),
    expense_cents: income ? 0 : item.amount_cents,
    income_cents: income ? item.amount_cents : 0,
    balance_cents: 0,
  }))
  const first = new Date(endMonth + "-01")
  first.setUTCMonth(first.getUTCMonth() - months + 1)
  const start = first.toISOString().slice(0, 10)

  function drill() {
    const params = new URLSearchParams({ start, end: monthEnd(endMonth) })
    params.set("category_id", String(row.category_id ?? 0))
    if (income || row.category_id == null) params.set("type", type)
    onClose()
    navigate(`/ledger?${params}`)
  }

  return (
    <ResponsiveModal title={`${row.name} · ${income ? "收入" : "支出"}趋势`} onClose={onClose}
      footer={<Button className="w-full" onClick={drill}>查看该分类明细 →</Button>}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl value={duration} onChange={setDuration} items={{ "6": "6 个月", "12": "12 个月" }} />
        <span className="text-xs tabular-nums text-[var(--muted)]">{start.slice(0, 7)} 至 {endMonth}</span>
      </div>
      {query.isError ? (
        <Button className="my-4" variant="secondary" onClick={() => void query.refetch()}>加载失败，重试</Button>
      ) : !items.length ? (
        <p className="py-12 text-center text-sm text-[var(--muted)]">{query.isPending ? "加载中…" : "暂无趋势数据"}</p>
      ) : (
        <>
          <div className="my-4 grid grid-cols-3 gap-2 break-all text-sm tabular-nums">
            <div><p className="text-xs text-[var(--muted)]">累计</p><MoneyText value={query.data?.total_cents} /></div>
            <div><p className="text-xs text-[var(--muted)]">月均</p><MoneyText value={query.data?.avg_cents} /></div>
            <div><p className="text-xs text-[var(--muted)]">峰值月份</p>{peak.month}</div>
          </div>
          <SmoothAreaChart rows={rows} height={200} field={income ? "income_cents" : "expense_cents"}
            color={income ? "var(--income)" : "var(--chart-expense)"} />
        </>
      )}
    </ResponsiveModal>
  )
}
