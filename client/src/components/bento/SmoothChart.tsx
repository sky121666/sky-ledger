import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts"
import { useApp } from "@/core"
import { formatMoney } from "@/lib/utils"
import type { CategoryRank, TrendPoint } from "@/types/api"

function useBoxWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const next = Math.floor(el.getBoundingClientRect().width)
      setWidth((prev) => (prev === next ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

function ChartTooltipBox({ active, payload, label }: { active?: boolean; payload?: Array<{ value?: number; name?: string }>; label?: string }) {
  const hidden = useApp().prefs.hide_amounts
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-[var(--radius-slot)] bg-[var(--card)] px-3 py-2 text-[12px] shadow-[var(--shadow-pop)]">
      {label && <div className="mb-1 font-medium text-[var(--muted)] tabular-nums">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 font-semibold text-[var(--ink)] tabular-nums">
          {entry.name && entry.name !== "v" && <span className="font-normal text-[var(--muted)]">{entry.name}</span>}
          <span>{hidden ? "••••" : formatMoney(Number(entry.value ?? 0))}</span>
        </div>
      ))}
    </div>
  )
}

function useHoverDedup(rows: TrendPoint[], onHoverPoint?: (p: TrendPoint | null) => void) {
  const lastIdxRef = useRef(-1)
  const handleMove = useCallback(
    (s: { activeTooltipIndex?: number | string | null }) => {
      if (!onHoverPoint) return
      const raw = s?.activeTooltipIndex
      const i = raw === null || raw === undefined || raw === "" ? -1 : Number(raw)
      const nextIdx = Number.isInteger(i) && rows[i] ? i : -1
      if (nextIdx === lastIdxRef.current) return
      lastIdxRef.current = nextIdx
      onHoverPoint(nextIdx >= 0 ? rows[nextIdx] : null)
    },
    [rows, onHoverPoint],
  )
  const handleLeave = useCallback(() => {
    if (!onHoverPoint || lastIdxRef.current === -1) return
    lastIdxRef.current = -1
    onHoverPoint(null)
  }, [onHoverPoint])
  return { handleMove, handleLeave }
}

const EMPTY_ROWS: TrendPoint[] = []
const EMPTY_CATS: CategoryRank[] = []
const FIELD_LABELS = { expense_cents: "支出", income_cents: "收入", balance_cents: "结余" } as const
const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 2 })

function AmountGuides({ series, autoDomain }: { series: [number[], string][]; autoDomain?: boolean }) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <>
      <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="var(--edge)" />
      <YAxis width={54} axisLine={false} tickLine={false} tickCount={4} allowDecimals={false}
        domain={autoDomain ? ["dataMin", "dataMax"] : undefined}
        tick={{ fill: "var(--muted)", fontSize: 11 }}
        tickFormatter={(v: number) => hidden ? "••••" : compact.format(v / 100)} />
      {series.map(([values, color], i) => {
        const mean = values.reduce((sum, v) => sum + v, 0) / values.length
        return values.length >= 2 && mean > 0
          ? <ReferenceLine key={i} y={mean} stroke={color} strokeOpacity={0.55} strokeDasharray="5 4" />
          : null
      })}
    </>
  )
}

export const SmoothAreaChart = memo(function SmoothAreaChart({
  rows = EMPTY_ROWS,
  field = "expense_cents",
  height = 148,
  color = "var(--accent)",
  seriesLabel,
  autoDomain = false,
  onHoverPoint,
}: {
  rows?: TrendPoint[]
  field?: "expense_cents" | "income_cents" | "balance_cents"
  height?: number
  color?: string
  seriesLabel?: string
  autoDomain?: boolean
  onHoverPoint?: (point: TrendPoint | null) => void
}) {
  const gid = useId().replace(/:/g, "")
  const [boxRef, width] = useBoxWidth()
  const { handleMove, handleLeave } = useHoverDedup(rows, onHoverPoint)
  const data = useMemo(
    () => rows.map((r) => ({ x: r.label || r.date || "", v: Number(r[field] ?? 0) })),
    [rows, field],
  )
  if (!rows.length) return <div ref={boxRef} className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <AreaChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} onMouseMove={handleMove} onMouseLeave={handleLeave}>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <AmountGuides autoDomain={autoDomain} series={[[data.map(r => r.v), color]]} />
          {data.length > 1 && (
            <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={32} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          )}
          <Tooltip isAnimationActive={false} content={<ChartTooltipBox />} cursor={{ stroke: "var(--edge-strong)", strokeWidth: 1, strokeDasharray: "3 4" }} />
          <Area type="monotone" dataKey="v" name={seriesLabel ?? FIELD_LABELS[field]} stroke={color} strokeWidth={2.25} fill={`url(#area-${gid})`} baseValue={autoDomain ? "dataMin" : undefined} activeDot={{ r: 5, fill: "var(--card)", stroke: color, strokeWidth: 2.5 }} dot={false} isAnimationActive={false} />
        </AreaChart>
      )}
    </div>
  )
})

export const RoundedBarChart = memo(function RoundedBarChart({
  rows = EMPTY_ROWS,
  height = 200,
  onHoverPoint,
}: {
  rows?: TrendPoint[]
  height?: number
  onHoverPoint?: (point: TrendPoint | null) => void
}) {
  const [boxRef, width] = useBoxWidth()
  const { handleMove, handleLeave } = useHoverDedup(rows, onHoverPoint)
  const data = useMemo(
    () => rows.map((r) => ({ x: r.label || r.date || "", 支出: Number(r.expense_cents ?? 0), 收入: Number(r.income_cents ?? 0) })),
    [rows],
  )
  if (!rows.length) return <div ref={boxRef} className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <BarChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={3} onMouseMove={handleMove} onMouseLeave={handleLeave}>
          <AmountGuides series={[[data.map(r => r.收入), "var(--income)"], [data.map(r => r.支出), "var(--chart-expense)"]]} />
          <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={28} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          <Tooltip isAnimationActive={false} content={<ChartTooltipBox />} cursor={{ fill: "var(--slot)", radius: 8 }} />
          <Bar dataKey="收入" fill="var(--income)" radius={[5, 5, 5, 5]} maxBarSize={14} isAnimationActive={false} />
          <Bar dataKey="支出" fill="var(--chart-expense)" radius={[5, 5, 5, 5]} maxBarSize={14} isAnimationActive={false} />
        </BarChart>
      )}
    </div>
  )
})

export const RoundedDonutChart = memo(function RoundedDonutChart({
  rows = EMPTY_CATS,
  size = 152,
  activeIndex = null,
  onHoverIndex,
  centerLabel,
  centerValue,
}: {
  rows?: CategoryRank[]
  size?: number
  activeIndex?: number | null
  onHoverIndex?: (idx: number | null) => void
  centerLabel?: string
  centerValue?: number
}) {
  const hidden = useApp().prefs.hide_amounts
  const { data, total } = useMemo(() => {
    const data: { name: string; value: number; index: number | null }[] = []
    let total = 0, other = 0
    rows.forEach(({ name, amount_cents: value }, index) => {
      total += value
      if (value <= 0) return
      if (data.length < 6) data.push({ name, value, index })
      else other += value
    })
    if (other) data.push({ name: "其他", value: other, index: null })
    return { data, total }
  }, [rows])
  const active = activeIndex === null || !(rows[activeIndex]?.amount_cents > 0)
    ? -1 : data.findIndex(d => d.index === activeIndex || d.index === null)
  if (!data.length) return null
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <PieChart width={size} height={size}>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius="68%" outerRadius="92%" paddingAngle={3} cornerRadius={6} stroke="none" isAnimationActive={false}
          onMouseEnter={(_, i) => onHoverIndex?.(data[i]?.index ?? null)}
          onMouseLeave={() => onHoverIndex?.(null)}>
          {data.map((d, i) => (
            <Cell key={d.index ?? "other"} fill="var(--accent)"
              fillOpacity={active === i ? 1 : (0.94 - i * 0.13) * (active < 0 ? 1 : 0.4)} />
          ))}
        </Pie>
        <Tooltip isAnimationActive={false} content={<ChartTooltipBox />} />
      </PieChart>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="max-w-[74%] truncate text-[11px] font-medium text-[var(--muted)]">{centerLabel ?? "合计"}</span>
        <span className="mt-0.5 max-w-[82%] truncate text-[13px] font-bold tabular-nums text-[var(--ink)]">{hidden ? "••••" : formatMoney(centerValue ?? total)}</span>
      </div>
    </div>
  )
})
