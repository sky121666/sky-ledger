import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { MoneyText, SmoothAreaChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { monthISO, todayISO } from "@/core"
import { api } from "@/platform/bridge"
import type { NetWorthHistoryResponse, TrendPoint } from "@/types/api"

const periods = { month: "本月", year: "今年" } as const
const metrics = {
  net_assets_cents: "净资产",
  assets_cents: "总资产",
  liabilities_cents: "总负债",
} as const
const compactSeg = "p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"

export function AccountNetWorthTrend({
  defaultPeriod = "month",
  monthValue = monthISO(),
  excludeLendingsNote = false,
}: {
  defaultPeriod?: "month" | "year"
  monthValue?: string
  excludeLendingsNote?: boolean
}) {
  const [period, setPeriod] = useState<"month" | "year">(defaultPeriod)
  const [metric, setMetric] = useState<keyof typeof metrics>("net_assets_cents")
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const value = period === "year" ? monthValue.slice(0, 4) : monthValue
  const path = `analytics/net-worth-history?period=${period}&value=${encodeURIComponent(value)}`
  const { data, isLoading, isError } = useQuery({
    queryKey: [path],
    queryFn: () => api(path) as Promise<NetWorthHistoryResponse>,
  })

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
    <section aria-label="净资产走势" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="text-sm font-semibold">净资产走势</h3>
          {excludeLendingsNote && <span className="text-[11.5px] text-[var(--muted)]">不含往来借条</span>}
        </div>
        <SegmentedControl
          value={period}
          onChange={(next) => {
            setPeriod(next)
            setHovered(null)
          }}
          items={periods}
          className={compactSeg}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl value={metric} onChange={setMetric} items={metrics} className={compactSeg} />
        {active && <span className="text-xs tabular-nums text-[var(--muted)]">{active.label}</span>}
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
            <SmoothAreaChart
              rows={rows}
              field="balance_cents"
              autoDomain
              seriesLabel={metrics[metric]}
              height={210}
              onHoverPoint={setHovered}
            />
          ) : (
            <p className="py-12 text-center text-xs text-[var(--muted)]">本月首日快照，暂无法绘制多日曲线</p>
          )}
        </>
      ) : (
        <p className="py-10 text-center text-sm text-[var(--muted)]">
          {isLoading ? "加载中…" : isError ? "净资产走势加载失败" : "暂无净资产数据"}
        </p>
      )}
    </section>
  )
}
