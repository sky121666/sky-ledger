import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

const TONE_COLOR = { accent: "var(--accent)", warn: "var(--warn)", danger: "var(--danger)", ink: "var(--ink)" } as const
export { SegmentedBar, StatTile, type SegmentedBarItem } from "./StatMeters"
export { StepCapsules } from "./StepCapsules"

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
  const progressTheta = Math.PI * (1 - safePct / 100)
  const tipX = cx + r * Math.cos(progressTheta)
  const tipY = cy - r * Math.sin(progressTheta)
  const pointerR1 = Math.max(2, r - strokeWidth / 2 - 2.5)
  const pointerR2 = Math.max(1, r - strokeWidth / 2 - 8.5)
  const pointer = {
    x1: cx + pointerR1 * Math.cos(progressTheta),
    y1: cy - pointerR1 * Math.sin(progressTheta),
    x2: cx + pointerR2 * Math.cos(progressTheta),
    y2: cy - pointerR2 * Math.sin(progressTheta),
  }
  let pacePos: { x: number; y: number } | null = null
  let paceTick: { x1: number; y1: number; x2: number; y2: number } | null = null
  if (typeof pacePercent === "number" && Number.isFinite(pacePercent)) {
    const theta = Math.PI * (1 - Math.min(100, Math.max(0, pacePercent)) / 100)
    pacePos = {
      x: cx + r * Math.cos(theta),
      y: cy - r * Math.sin(theta),
    }
    const tickR1 = Math.max(2, r - strokeWidth / 2 - 2)
    const tickR2 = r + strokeWidth / 2 + 2
    paceTick = {
      x1: cx + tickR1 * Math.cos(theta),
      y1: cy - tickR1 * Math.sin(theta),
      x2: cx + tickR2 * Math.cos(theta),
      y2: cy - tickR2 * Math.sin(theta),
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
          <line
            x1={paceTick.x1}
            y1={paceTick.y1}
            x2={paceTick.x2}
            y2={paceTick.y2}
            stroke="var(--ink)"
            strokeOpacity={0.45}
            strokeWidth={1.75}
            strokeLinecap="round"
          />
        )}
        <line
          x1={pointer.x1}
          y1={pointer.y1}
          x2={pointer.x2}
          y2={pointer.y2}
          stroke={TONE_COLOR[tone]}
          strokeOpacity={0.85}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <circle
          cx={tipX}
          cy={tipY}
          r={strokeWidth * 0.34}
          fill="var(--card)"
          stroke={TONE_COLOR[tone]}
          strokeWidth={2}
        />
      </svg>
      {pacePos && paceTitle && (
        <span
          title={paceTitle}
          className="pointer-events-auto absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ left: pacePos.x, top: pacePos.y }}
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
