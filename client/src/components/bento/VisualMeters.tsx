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
          className="motion-safe:transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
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
