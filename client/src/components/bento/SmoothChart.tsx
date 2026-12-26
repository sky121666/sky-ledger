import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { donutPaths, trendLayout, type Field, type Series } from "./chartMath"
import { useApp } from "@/core"
import { categoryTint, donutData, monoOpacity } from "./chartPalette"
import { formatMoney } from "@/lib/utils"
import type { CategoryRank, TrendPoint } from "@/types/api"

export function useBoxWidth<T extends Element = HTMLDivElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(360)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const next = Math.floor(el.getBoundingClientRect().width)
      if (next > 0) setWidth((prev) => (prev === next ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

function ChartTooltipBox({ payload, label, position, bottom }: {
  payload: { name: string; value: number }[]
  label?: string
  position: number
  bottom: boolean
}) {
  const hidden = useApp().prefs.hide_amounts
  const offset = Math.min(1, Math.max(0, position)) * 100
  return (
    <div role="tooltip" className="pointer-events-none absolute z-10 w-max max-h-full max-w-full overflow-hidden rounded-[var(--radius-slot)] bg-[var(--card)] px-3 py-2 text-[12px] shadow-[var(--shadow-pop)]"
      style={{ left: `${offset}%`, transform: `translateX(-${offset}%)`, [bottom ? "bottom" : "top"]: 0 }}>
      {label && <div className="mb-1 font-medium text-[var(--muted)] tabular-nums">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-3 font-semibold text-[var(--ink)] tabular-nums">
          {entry.name && entry.name !== "v" && <span className="font-normal text-[var(--muted)]">{entry.name}</span>}
          <span>{hidden ? "••••" : formatMoney(entry.value)}</span>
        </div>
      ))}
    </div>
  )
}

const EMPTY_ROWS: TrendPoint[] = []
const EMPTY_CATS: CategoryRank[] = []
const FIELD_LABELS = { expense_cents: "支出", income_cents: "收入", balance_cents: "结余" } as const
const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 2 })

type TrendProps = {
  rows?: TrendPoint[]
  height?: number
  emptyText?: string
  onHoverPoint?: (point: TrendPoint | null) => void
}

function TrendChart({ rows = EMPTY_ROWS, height, emptyText, onHoverPoint, series, autoDomain }: TrendProps & {
  height: number
  series: Series[]
  autoDomain?: boolean
}) {
  const hidden = useApp().prefs.hide_amounts
  const gid = useId()
  const [boxRef, width] = useBoxWidth()
  const [hover, setHover] = useState(-1)
  const last = useRef(-1)
  const plot = useMemo(() => trendLayout(rows, series, width, height, autoDomain), [rows, series, width, height, autoDomain])
  const { x, y, left, right, bottom, curve, values } = plot
  const allZero = rows.length > 0 && values.every(vs => vs.every(v => v === 0))
  const zeroHint = emptyText ?? (series.length === 1 ? `暂无${series[0].name}记录` : "暂无收支记录")
  const color = series[0].color
  const active = rows[hover] !== undefined
  const focal = active ? hover : Math.max(0, rows.length - 1)
  function select(index: number) {
    if (last.current === index) return
    last.current = index
    setHover(index)
    onHoverPoint?.(rows[index] ?? null)
  }
  useLayoutEffect(() => {
    if (hover >= rows.length) select(-1)
  }, [rows, hover])
  function track(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - rect.left) * width / (rect.width || width)
    const py = (event.clientY - rect.top) * height / (rect.height || height)
    select(px >= left && px <= right && py >= 8 && py <= bottom ? plot.indexAt(px) : -1)
  }
  if (!rows.length) return <div ref={boxRef} className="flex items-center justify-center text-[13px] text-[var(--muted)]" style={{ height }}>暂无趋势数据</div>
  if (allZero) {
    return (
      <div ref={boxRef} className="sky-chart relative w-full" style={{ height }}>
        <svg className="sky-chart-surface" width="100%" height={height} viewBox={`0 0 ${width} ${height}`}
          role="img" aria-label={series.map(s => s.name).join("、") + "趋势"} fontSize={11} fill="var(--muted)">
          <g className="sky-chart-grid-horizontal">
            <g transform={`translate(0 ${bottom})`}>
              <line x1={left} x2={right} strokeDasharray="3 4" stroke="var(--edge)" />
              <text x={left - 6} y={4} textAnchor="end">{hidden ? "••••" : "0"}</text>
            </g>
          </g>
          {plot.dates.map(t => <text key={t.x} x={t.x} y={height - 12} textAnchor="middle">{t.label}</text>)}
          <text x={(left + right) / 2} y={(8 + bottom) / 2} textAnchor="middle" fontSize={12.5} opacity={0.78}>{zeroHint}</text>
        </svg>
      </div>
    )
  }
  return (
    <div ref={boxRef} className="sky-chart relative w-full touch-pan-y" style={{ height }}
      onPointerDown={track} onPointerMove={track} onPointerLeave={() => select(-1)} onPointerCancel={() => select(-1)}>
      <svg className="sky-chart-surface" width="100%" height={height} viewBox={`0 0 ${width} ${height}`}
        role="img" aria-label={series.map(s => s.name).join("、") + "趋势"} fontSize={11} fill="var(--muted)">
        <g className="sky-chart-grid-horizontal">
          {plot.ticks.map(v => (
            <g key={v} transform={`translate(0 ${y(v)})`}>
              <line x1={left} x2={right} strokeDasharray="3 4" stroke="var(--edge)" />
              <text x={left - 6} y={4} textAnchor="end">{hidden ? "••••" : compact.format(v / 100)}</text>
            </g>
          ))}
        </g>
        {plot.dates.map(t => <text key={t.x} x={t.x} y={height - 12} textAnchor="middle">{t.label}</text>)}
        {active && !curve && <rect x={x(hover) - plot.stride / 2} y={8} width={plot.stride} height={bottom - 8} rx={8} fill="var(--slot)" />}
        {curve ? (
          <>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.26} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
            <path d={curve.fill} fill={`url(#${gid})`} />
            <path className="sky-chart-area-curve" d={curve.stroke} fill="none" stroke={color} strokeWidth={2.25} strokeLinecap="round" />
          </>
        ) : plot.bars.map((bar, i) => <rect key={i} {...bar} rx={5} />)}
        {plot.means.map((m, i) => (
          <line key={i} className="sky-chart-reference-line" x1={left} x2={right} y1={m.y} y2={m.y}
            stroke={m.color} strokeOpacity={0.55} strokeDasharray="5 4" />
        ))}
        {active && <line x1={x(hover)} x2={x(hover)} y1={8} y2={bottom} stroke="var(--edge-strong)" strokeDasharray="3 4" />}
        {curve && rows.length >= 1 && (
          <g>
            <circle cx={x(focal)} cy={y(values[0][focal])} r={active ? 8 : 6.5} fill={color} fillOpacity={0.2} />
            <circle cx={x(focal)} cy={y(values[0][focal])} r={active ? 4.2 : 3.2} fill="var(--card)" stroke={color} strokeWidth={2.25} />
          </g>
        )}
      </svg>
      {active && <ChartTooltipBox label={plot.labels[hover]} position={x(hover) / width}
        bottom={y(Math.max(...values.map(v => v[hover]))) < height / 2}
        payload={series.map((s, j) => ({ name: s.name, value: values[j][hover] }))} />}
    </div>
  )
}

export const SmoothAreaChart = memo(function SmoothAreaChart({
  field = "expense_cents", height = 148, color = "var(--accent)", seriesLabel, autoDomain = false, ...props
}: TrendProps & { field?: Field; color?: string; seriesLabel?: string; autoDomain?: boolean }) {
  const series = useMemo(() => [{ field, color, name: seriesLabel ?? FIELD_LABELS[field] }], [field, color, seriesLabel])
  return <TrendChart {...props} height={height} series={series} autoDomain={autoDomain} />
})

const BAR_SERIES: Series[] = [
  { field: "income_cents", name: "收入", color: "var(--income)" },
  { field: "expense_cents", name: "支出", color: "var(--chart-expense)" },
]

export const RoundedBarChart = memo(function RoundedBarChart({ height = 200, ...props }: TrendProps) {
  return <TrendChart {...props} height={height} series={BAR_SERIES} />
})

export const RoundedDonutChart = memo(function RoundedDonutChart({
  rows = EMPTY_CATS, size = 152, activeIndex = null, onHoverIndex, centerLabel, centerValue, centerText,
}: {
  rows?: CategoryRank[]
  size?: number
  activeIndex?: number | null
  onHoverIndex?: (idx: number | null) => void
  centerLabel?: string
  centerValue?: number
  centerText?: string
}) {
  const { hide_amounts: hidden, accent } = useApp().prefs
  const { data, total } = useMemo(() => donutData(rows), [rows])
  const radius = size / 2
  const sectors = useMemo(() => donutPaths(data, radius), [data, radius])
  const [hover, setHover] = useState(-1)
  const touch = useRef(false)
  const active = activeIndex === null || (activeIndex !== -1 && !(rows[activeIndex]?.amount_cents > 0))
    ? -1 : data.findIndex(d => d.index === activeIndex || d.index === null)
  if (!data.length) return null
  return (
    <div className="sky-chart relative shrink-0" style={{ width: size, height: size }}>
      <svg className="sky-chart-surface" width={size} height={size} role="img" aria-label="分类构成" onPointerEnter={e => { touch.current = e.pointerType === "touch" }}>
        <g transform={`translate(${radius} ${radius})`} className="cursor-pointer">
          {data.map((d, i) => (
            <g key={d.index ?? "other"} className="sky-chart-pie-sector"
              onMouseEnter={() => { if (!touch.current) { setHover(i); onHoverIndex?.(d.index) } }}
              onMouseLeave={() => { if (!touch.current) { setHover(-1); onHoverIndex?.(null) } }}
              onClick={() => onHoverIndex?.(active === i ? null : (d.index ?? -1))}>
              <path d={sectors[i].d} fill={accent === "mono" ? "var(--ink)" : categoryTint(d.index === null ? null : rows[d.index])}
                fillOpacity={active === i ? 1 : (accent === "mono" ? monoOpacity(d.index ?? i) : 0.9) * (active < 0 ? 1 : 0.4)} />
            </g>
          ))}
        </g>
      </svg>
      {data[hover] && <ChartTooltipBox payload={[data[hover]]} position={0.5 + sectors[hover].center[0] / size}
        bottom={sectors[hover].center[1] < 0} />}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="max-w-[74%] truncate text-[11px] font-medium text-[var(--muted)]">{centerLabel ?? "合计"}</span>
        <span className="mt-0.5 max-w-[82%] truncate text-[13px] font-bold tabular-nums text-[var(--ink)]">{centerText ?? (hidden ? "••••" : formatMoney(centerValue ?? total))}</span>
      </div>
    </div>
  )
})
