import { useMemo, useState } from "react"
import { todayISO } from "@/core"
import { BentoCard, MoneyText, SmoothAreaChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { TrendPoint } from "@/types/api"
import { useAnalyticsNetWorthHistory, type AnalyticsPeriod } from "./api"

const metrics = { net_assets_cents: "净资产", assets_cents: "总资产", liabilities_cents: "总负债" }

export function NetWorthHistoryCard({ period, monthValue, start, end, span = 12 }: {
  period: AnalyticsPeriod; monthValue: string; start?: string; end?: string; span?: 5 | 7 | 12
}) {
  const { data, isLoading, isError } = useAnalyticsNetWorthHistory(period, monthValue, start, end)
  const [metric, setMetric] = useState<keyof typeof metrics>("net_assets_cents")
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const today = todayISO()
  const visiblePoints = useMemo(() => {
    const points = data?.items ?? []
    if (data?.period === "month" && data.value === today.slice(0, 7)) {
      return points.filter((point) => point.label <= today)
    }
    return points
  }, [data, today])
  const rows = useMemo<TrendPoint[]>(
    () =>
      visiblePoints.map((point) => ({
        label: point.label,
        balance_cents: point[metric],
        income_cents: 0,
        expense_cents: 0,
      })),
    [visiblePoints, metric],
  )
  const active = rows.find((row) => row.label === hovered?.label) ?? rows.at(-1)
  const lastNet = visiblePoints.at(-1)?.net_assets_cents
  const periodChange = data && lastNet !== undefined ? lastNet - data.start_net_cents : data?.change_cents

  return (
    <BentoCard span={span} title="净资产走势" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl value={metric} onChange={setMetric} items={metrics} />
        {active && <span className="text-xs text-[var(--muted)]">{active.label}</span>}
      </div>
      {active ? (
        <>
          <div className="my-3 flex flex-wrap items-baseline justify-between gap-2 break-all">
            <MoneyText value={active.balance_cents} className="text-xl" />
            <span className="text-xs text-[var(--muted)]">
              净资产较期初 <MoneyText signed value={periodChange} />
            </span>
          </div>
          {rows.length >= 2 ? (
            <SmoothAreaChart rows={rows} field="balance_cents" autoDomain seriesLabel={metrics[metric]}
              height={260} onHoverPoint={setHovered} />
          ) : (
            <p className="py-16 text-center text-xs text-[var(--muted)]">{period === "custom" ? "区间内仅有一个快照，暂无法绘制曲线" : "本月首日快照，暂无法绘制多日曲线"}</p>
          )}
        </>
      ) : (
        <p className="py-12 text-center text-sm text-[var(--muted)]">
          {isLoading ? "加载中…" : isError ? "净资产走势加载失败" : period === "custom" ? "区间内暂无净资产数据" : "暂无净资产数据"}
        </p>
      )}
    </BentoCard>
  )
}
