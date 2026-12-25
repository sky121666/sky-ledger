import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

const TONE_COLOR = { accent: "var(--accent)", warn: "var(--warn)", danger: "var(--danger)", ink: "var(--ink)" } as const
const STEP_BG = { accent: "bg-[var(--accent)]", warn: "bg-[var(--warn)]", danger: "bg-[var(--danger)]" } as const
export { SegmentedBar, StatTile, type SegmentedBarItem } from "./StatMeters"

export function RingGauge({
  percent,
  pacePercent,
  size = 96,
  strokeWidth = 8,
  tone = "accent",
  label,
  sub,
  className,
}: {
  percent: number
  pacePercent?: number
  size?: number
  strokeWidth?: number
  tone?: keyof typeof TONE_COLOR
  label?: ReactNode
  sub?: ReactNode
  className?: string
}) {
  const safePct = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0
  const center = size / 2
  const radius = Math.max(2, (size - strokeWidth) / 2 - (typeof pacePercent === "number" ? 1.5 : 0))
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - safePct / 100)
  let paceTick: { x1: number; y1: number; x2: number; y2: number } | null = null
  if (typeof pacePercent === "number" && Number.isFinite(pacePercent)) {
    const angle = (Math.min(100, Math.max(0, pacePercent)) / 100) * 2 * Math.PI - Math.PI / 2
    const r1 = Math.max(2, radius - strokeWidth / 2 - 2)
    const r2 = Math.max(1, radius - strokeWidth / 2 - 5.5)
    paceTick = {
      x1: center + r1 * Math.cos(angle),
      y1: center + r1 * Math.sin(angle),
      x2: center + r2 * Math.cos(angle),
      y2: center + r2 * Math.sin(angle),
    }
  }
  return (
    <div className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={center} cy={center} r={radius} fill="none" stroke="var(--slot-hover)" strokeWidth={strokeWidth} />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={TONE_COLOR[tone]}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
          className="motion-safe:transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        />
        {paceTick && (
          <line x1={paceTick.x1} y1={paceTick.y1} x2={paceTick.x2} y2={paceTick.y2}
            stroke="var(--muted)" strokeOpacity={0.65} strokeWidth={1.75} strokeLinecap="round" />
        )}
      </svg>
      {(label !== undefined || sub !== undefined) && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
          {label !== undefined && (
            <span className={cn("font-bold tabular-nums tracking-[-0.03em] text-[var(--ink)]", size >= 88 ? "text-[22px]" : size >= 60 ? "text-[14px]" : "text-[11px]")}>
              {label}
            </span>
          )}
          {sub !== undefined && <span className="mt-1 text-[11px] font-medium text-[var(--muted)]">{sub}</span>}
        </div>
      )}
    </div>
  )
}

export function ArcGauge({
  percent,
  pacePercent,
  paceTitle,
  size = 128,
  strokeWidth = 9.5,
  tone = "accent",
  label,
  sub,
  className,
}: {
  percent: number
  pacePercent?: number
  paceTitle?: string
  size?: number
  strokeWidth?: number
  tone?: keyof typeof TONE_COLOR
  label?: ReactNode
  sub?: ReactNode
  className?: string
}) {
  const safePct = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0
  const cx = size / 2
  const r = Math.max(10, (size - strokeWidth) / 2 - 3)
  const cy = r + strokeWidth / 2 + 3
  const svgHeight = Math.ceil(cy + strokeWidth / 2 + 2)
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`
  const arcLen = Math.PI * r
  const dashOffset = arcLen * (1 - safePct / 100)
  let paceTick: { x1: number; y1: number; x2: number; y2: number } | null = null
  if (typeof pacePercent === "number" && Number.isFinite(pacePercent)) {
    const theta = Math.PI * (1 - Math.min(100, Math.max(0, pacePercent)) / 100)
    const r1 = Math.max(2, r - strokeWidth / 2 - 2)
    const r2 = Math.max(1, r - strokeWidth / 2 - 5.5)
    paceTick = {
      x1: cx + r1 * Math.cos(theta),
      y1: cy - r1 * Math.sin(theta),
      x2: cx + r2 * Math.cos(theta),
      y2: cy - r2 * Math.sin(theta),
    }
  }
  return (
    <div className={cn("relative inline-flex shrink-0 flex-col items-center justify-end", className)} style={{ width: size, height: svgHeight }}>
      <svg width={size} height={svgHeight} viewBox={`0 0 ${size} ${svgHeight}`} aria-hidden="true">
        <path d={d} fill="none" stroke="var(--slot-hover)" strokeWidth={strokeWidth} strokeLinecap="round" />
        <path
          d={d}
          fill="none"
          stroke={TONE_COLOR[tone]}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={arcLen}
          strokeDashoffset={dashOffset}
          className="motion-safe:transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        />
        {paceTick && (
          <line x1={paceTick.x1} y1={paceTick.y1} x2={paceTick.x2} y2={paceTick.y2}
            stroke="var(--muted)" strokeOpacity={0.65} strokeWidth={1.75} strokeLinecap="round" />
        )}
      </svg>
      {paceTick && paceTitle && (
        <span
          title={paceTitle}
          className="pointer-events-auto absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ left: paceTick.x2, top: paceTick.y2 }}
        />
      )}
      {(label !== undefined || sub !== undefined) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 flex flex-col items-center text-center leading-none">
          {label !== undefined && (
            <span className={cn("font-bold tabular-nums tracking-[-0.03em] text-[var(--ink)]", size >= 136 ? "text-[24px]" : "text-[21px]")}>
              {label}
            </span>
          )}
          {sub !== undefined && <span className="mt-1 text-[11px] font-medium text-[var(--muted)]">{sub}</span>}
        </div>
      )}
    </div>
  )
}

export function StepCapsules({
  total,
  completed,
  tone = "accent",
  highlightNext = false,
  className,
}: {
  total: number
  completed: number
  tone?: keyof typeof STEP_BG
  highlightNext?: boolean
  className?: string
}) {
  const safeTotal = Math.max(0, Math.floor(total))
  const safeDone = Math.max(0, Math.min(safeTotal, Math.floor(completed)))
  if (safeTotal >= 2 && safeTotal <= 18) {
    return (
      <div className={cn("flex w-full items-center gap-1", className)} aria-hidden="true">
        {Array.from({ length: safeTotal }, (_, i) => (
          <span
            key={i}
            data-step-capsule="true"
            className={cn(
              "h-2 flex-1 rounded-[var(--radius-chip)] motion-safe:transition-colors duration-300",
              i < safeDone ? STEP_BG[tone] : i === safeDone && highlightNext ? "bg-[var(--warn)]/65" : "bg-[var(--slot-hover)]",
            )}
          />
        ))}
      </div>
    )
  }
  const pct = safeTotal > 0 ? Math.min(100, Math.max(0, (safeDone / safeTotal) * 100)) : 0
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]", className)} aria-hidden="true">
      <div className={cn("h-full rounded-[var(--radius-chip)] motion-safe:transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", STEP_BG[tone])} style={{ width: `${pct}%` }} />
    </div>
  )
}
