import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

const TONE_COLOR = { accent: "var(--accent)", warn: "var(--warn)", danger: "var(--danger)", ink: "var(--ink)" } as const
const STEP_BG = { accent: "bg-[var(--accent)]", warn: "bg-[var(--warn)]", danger: "bg-[var(--danger)]" } as const
const DEFAULT_SEG_OPACITIES = [1, 0.75, 0.54, 0.38, 0.24]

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
  let pacePoint: { x: number; y: number } | null = null
  if (typeof pacePercent === "number" && Number.isFinite(pacePercent)) {
    const angle = (Math.min(100, Math.max(0, pacePercent)) / 100) * 2 * Math.PI - Math.PI / 2
    pacePoint = { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) }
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
          className="transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        />
        {pacePoint && (
          <circle cx={pacePoint.x} cy={pacePoint.y} r={Math.max(3, strokeWidth * 0.45)} fill="var(--card)" stroke="var(--ink)" strokeWidth={1.75} />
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

export interface SegmentedBarItem {
  key: string
  label?: string
  value: number
  color?: string
  opacity?: number
}

export function SegmentedBar({
  segments,
  heightClass = "h-2.5",
  showLegend = false,
  className,
}: {
  segments: SegmentedBarItem[]
  heightClass?: string
  showLegend?: boolean
  className?: string
}) {
  const valid = segments.filter((s) => Number.isFinite(s.value) && s.value > 0)
  const total = valid.reduce((sum, s) => sum + s.value, 0)
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className={cn("flex w-full gap-[2px] overflow-hidden rounded-full bg-[var(--slot)]", heightClass)} aria-hidden="true">
        {total > 0 &&
          valid.map((seg, idx) => (
            <div
              key={seg.key}
              className="h-full min-w-[3px] first:rounded-l-full last:rounded-r-full transition-[width,background-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                width: `${(seg.value / total) * 100}%`,
                background: seg.color ?? "var(--accent)",
                opacity: seg.opacity ?? (seg.color ? 1 : DEFAULT_SEG_OPACITIES[idx] ?? 0.2),
              }}
            />
          ))}
      </div>
      {showLegend && total > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--muted)]">
          {valid.slice(0, 4).map((seg, idx) => (
            <span key={seg.key} className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: seg.color ?? "var(--accent)", opacity: seg.opacity ?? (seg.color ? 1 : DEFAULT_SEG_OPACITIES[idx] ?? 0.2) }}
                aria-hidden="true"
              />
              {seg.label && <span className="max-w-[92px] truncate">{seg.label}</span>}
              <span className="font-medium tabular-nums text-[var(--ink-secondary)]">{Math.round((seg.value / total) * 100)}%</span>
            </span>
          ))}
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
              "h-2 flex-1 rounded-full transition-colors duration-300",
              i < safeDone ? STEP_BG[tone] : i === safeDone && highlightNext ? "bg-[var(--warn)]/65" : "bg-[var(--slot-hover)]",
            )}
          />
        ))}
      </div>
    )
  }
  const pct = safeTotal > 0 ? Math.min(100, Math.max(0, (safeDone / safeTotal) * 100)) : 0
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-[var(--slot)]", className)} aria-hidden="true">
      <div className={cn("h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", STEP_BG[tone])} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function StatTile({
  label,
  value,
  hint,
  dotColor,
  active = false,
  onClick,
  className,
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  dotColor?: string
  active?: boolean
  onClick?: () => void
  className?: string
}) {
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--muted)]">
        {dotColor && <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: dotColor }} aria-hidden="true" />}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 truncate text-[15px] font-bold tabular-nums tracking-[-0.02em] text-[var(--ink)]">{value}</div>
      {hint && <div className="mt-0.5 truncate text-[11.5px] tabular-nums text-[var(--muted)]">{hint}</div>}
    </>
  )
  const baseClass = cn(
    "min-w-0 rounded-[14px] bg-[var(--slot)]/75 px-3.5 py-2.5 text-left transition-colors",
    onClick && "cursor-pointer outline-none hover:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
    active && "bg-[var(--accent-soft)]/45 ring-1 ring-[var(--accent)]",
    className,
  )
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active} className={baseClass}>{body}</button>
  ) : (
    <div className={baseClass}>{body}</div>
  )
}
