import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, Tooltip, XAxis, YAxis } from "recharts"
import { useApp } from "@/core"
import { formatMoney } from "@/lib/utils"
import type { CategoryRank, TrendPoint } from "@/types/api"
import { resolveIconColor } from "./EntityIcon"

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
    <div className="rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2 text-[12px] shadow-[var(--shadow-pop)]">
      {label && <div className="mb-1 font-medium text-[var(--muted)] tabular-nums">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 font-semibold text-[var(--ink)] tabular-nums">
          {entry.name && entry.name !== "v" && <span className="font-normal text-[var(--muted)]">{entry.name}</span>}
          <span>{hidden ? "****" : formatMoney(Number(entry.value ?? 0))}</span>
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
const MONO_SHADES = [0.92, 0.72, 0.54, 0.38, 0.25, 0.16]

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
  if (!rows.length) return <div className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <AreaChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 12, bottom: 0 }} onMouseMove={handleMove} onMouseLeave={handleLeave}>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {autoDomain && <YAxis hide domain={["dataMin", "dataMax"]} />}
          {data.length > 1 && (
            <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={32} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          )}
          <Tooltip content={<ChartTooltipBox />} cursor={{ stroke: "var(--edge-strong)", strokeWidth: 1, strokeDasharray: "3 4" }} />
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
  if (!rows.length) return <div className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <BarChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 12, bottom: 0 }} barGap={3} onMouseMove={handleMove} onMouseLeave={handleLeave}>
          <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={28} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          <Tooltip content={<ChartTooltipBox />} cursor={{ fill: "var(--slot)", radius: 8 }} />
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
  centerLabel,
  centerValue,
}: {
  rows?: CategoryRank[]
  size?: number
  activeIndex?: number | null
  centerLabel?: string
  centerValue?: number
}) {
  const { prefs } = useApp()
  const hidden = prefs.hide_amounts
  const mono = prefs.accent === "mono"
  const { data, total } = useMemo(() => {
    const sum = rows.reduce((acc, r) => acc + Number(r.amount_cents || 0), 0)
    const positive = rows.filter((r) => Number(r.amount_cents || 0) > 0)
    return {
      total: sum,
      data: positive.slice(0, 6).map((r) => ({ name: r.name, value: Number(r.amount_cents), icon: r.icon })),
    }
  }, [rows])
  if (!data.length) return null
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <PieChart width={size} height={size}>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius="68%" outerRadius="92%" paddingAngle={3} cornerRadius={6} stroke="none" isAnimationActive={false}>
          {data.map((d, i) => (
            <Cell
              key={d.name}
              fill={mono ? "var(--ink)" : resolveIconColor(d.icon)}
              fillOpacity={mono ? (activeIndex === i ? 1 : (MONO_SHADES[i] ?? 0.16) * (activeIndex != null ? 0.45 : 1)) : (activeIndex === null || activeIndex === i ? 0.94 : 0.35)}
            />
          ))}
        </Pie>
        <Tooltip content={<ChartTooltipBox />} />
      </PieChart>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="max-w-[74%] truncate text-[11px] font-medium text-[var(--muted)]">{centerLabel ?? "合计"}</span>
        <span className="mt-0.5 max-w-[82%] truncate text-[13px] font-bold tabular-nums text-[var(--ink)]">{hidden ? "****" : formatMoney(centerValue ?? total)}</span>
      </div>
    </div>
  )
})
