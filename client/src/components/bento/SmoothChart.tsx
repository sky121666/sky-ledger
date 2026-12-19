import { useId, useLayoutEffect, useRef, useState } from "react"
import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, Tooltip, XAxis } from "recharts"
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
    <div className="rounded-xl border border-[var(--edge)] bg-[var(--card)]/94 px-3 py-2 text-[12px] shadow-[var(--shadow-pop)] backdrop-blur-xl">
      {label && <div className="mb-1 font-medium text-[var(--muted)] tabular-nums">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 font-semibold text-[var(--ink)] tabular-nums">
          {entry.name && <span className="font-normal text-[var(--muted)]">{entry.name}</span>}
          <span>{hidden ? "****" : formatMoney(Number(entry.value ?? 0))}</span>
        </div>
      ))}
    </div>
  )
}

const pickPoint = (rows: TrendPoint[], onHoverPoint?: (p: TrendPoint | null) => void) => (s: { activeTooltipIndex?: number | string | null }) => {
  const i = Number(s?.activeTooltipIndex)
  onHoverPoint?.(Number.isInteger(i) && rows[i] ? rows[i] : null)
}

export function SmoothAreaChart({
  rows = [],
  field = "expense_cents",
  height = 148,
  color = "var(--accent)",
  onHoverPoint,
}: {
  rows?: TrendPoint[]
  field?: "expense_cents" | "income_cents" | "balance_cents"
  height?: number
  color?: string
  onHoverPoint?: (point: TrendPoint | null) => void
}) {
  const gid = useId().replace(/:/g, "")
  const [boxRef, width] = useBoxWidth()
  if (!rows.length) return <div className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  const data = rows.map((r) => ({ x: r.label || r.date || "", v: Number(r[field] ?? 0) }))
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <AreaChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 12, bottom: 0 }} onMouseMove={pickPoint(rows, onHoverPoint)} onMouseLeave={() => onHoverPoint?.(null)}>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {data.length > 1 && (
            <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={32} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          )}
          <Tooltip content={<ChartTooltipBox />} cursor={{ stroke: "var(--edge-strong)", strokeWidth: 1, strokeDasharray: "3 4" }} />
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2.25} fill={`url(#area-${gid})`} activeDot={{ r: 5, fill: "var(--card)", stroke: color, strokeWidth: 2.5 }} dot={false} isAnimationActive={false} />
        </AreaChart>
      )}
    </div>
  )
}

export function RoundedBarChart({ rows = [], height = 200, onHoverPoint }: { rows?: TrendPoint[]; height?: number; onHoverPoint?: (point: TrendPoint | null) => void }) {
  const [boxRef, width] = useBoxWidth()
  if (!rows.length) return <div className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  const data = rows.map((r) => ({ x: r.label || r.date || "", 支出: Number(r.expense_cents ?? 0), 收入: Number(r.income_cents ?? 0) }))
  return (
    <div ref={boxRef} style={{ width: "100%", height }}>
      {width > 0 && (
        <BarChart width={width} height={height} data={data} margin={{ top: 8, right: 12, left: 12, bottom: 0 }} barGap={3} onMouseMove={pickPoint(rows, onHoverPoint)} onMouseLeave={() => onHoverPoint?.(null)}>
          <XAxis dataKey="x" axisLine={false} tickLine={false} padding={{ left: 8, right: 8 }} minTickGap={28} tick={{ fill: "var(--muted)", fontSize: 11 }} tickFormatter={(v: string) => (v.length === 10 ? v.slice(5) : v)} />
          <Tooltip content={<ChartTooltipBox />} cursor={{ fill: "var(--slot)", radius: 8 }} />
          <Bar dataKey="收入" fill="var(--accent)" radius={[5, 5, 5, 5]} maxBarSize={14} isAnimationActive={false} />
          <Bar dataKey="支出" fill="var(--ink)" fillOpacity={0.28} radius={[5, 5, 5, 5]} maxBarSize={14} isAnimationActive={false} />
        </BarChart>
      )}
    </div>
  )
}

const donutShades = [1, 0.78, 0.58, 0.42, 0.28, 0.18]

export function RoundedDonutChart({ rows = [], size = 152, activeIndex = null, centerLabel, centerValue }: { rows?: CategoryRank[]; size?: number; activeIndex?: number | null; centerLabel?: string; centerValue?: number }) {
  const hidden = useApp().prefs.hide_amounts
  const total = rows.reduce((sum, r) => sum + Number(r.amount_cents || 0), 0)
  if (!rows.length || total <= 0) return null
  const data = rows.slice(0, 6).map((r) => ({ name: r.name, value: Number(r.amount_cents) }))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <PieChart width={size} height={size}>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius="68%" outerRadius="92%" paddingAngle={3} cornerRadius={6} stroke="none" isAnimationActive={false}>
          {data.map((d, i) => (
            <Cell key={d.name} fill="var(--accent)" fillOpacity={activeIndex === i ? 1 : (donutShades[i] ?? 0.18) * (activeIndex != null ? 0.45 : 1)} />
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
}
