import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

const DEFAULT_SEG_OPACITIES = [1, 0.75, 0.54, 0.38, 0.24]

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
  onSelect,
  activeKey,
  className,
}: {
  segments: SegmentedBarItem[]
  heightClass?: string
  showLegend?: boolean
  onSelect?: (key: string) => void
  activeKey?: string
  className?: string
}) {
  const valid = segments.filter((s) => Number.isFinite(s.value) && s.value > 0)
  const Segment = onSelect ? "button" : "div"
  const Legend = onSelect ? "button" : "span"
  const hasSelection = onSelect && activeKey && valid.some(seg => seg.key === activeKey)
  const interaction = (key: string) => onSelect ? {
    type: "button" as const,
    "aria-pressed": activeKey === key,
    onClick: () => onSelect(key),
  } : {}
  const tint = (seg: SegmentedBarItem, idx: number) => ({
    background: seg.color ?? "var(--accent)",
    opacity: hasSelection ? (activeKey === seg.key ? 1 : 0.45)
      : seg.opacity ?? (seg.color ? 1 : DEFAULT_SEG_OPACITIES[idx] ?? 0.2),
  })
  const total = valid.reduce((sum, s) => sum + s.value, 0)
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className={cn("flex w-full gap-[2px] overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]", heightClass)} aria-hidden={onSelect ? undefined : true}>
        {total > 0 &&
          valid.map((seg, idx) => (
            <Segment
              key={seg.key}
              {...interaction(seg.key)}
              aria-label={onSelect ? seg.label ?? seg.key : undefined}
              className={cn("h-full min-w-[3px] motion-safe:transition-[width,background-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                onSelect && "cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ink)]")}
              style={{
                width: `${(seg.value / total) * 100}%`,
                ...tint(seg, idx),
              }}
            />
          ))}
      </div>
      {showLegend && total > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--muted)]">
          {valid.map((seg, idx) => (
            <Legend key={seg.key} {...interaction(seg.key)} className={cn(
              "inline-flex max-w-full min-w-0 items-center gap-1.5",
              onSelect && "cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              hasSelection && (activeKey === seg.key ? "font-semibold text-[var(--ink)]" : "opacity-60"),
            )}>
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={tint(seg, idx)}
                aria-hidden="true"
              />
              {seg.label && <span className="sky-label-lock min-w-0 wrap-anywhere" data-text={seg.label}><span>{seg.label}</span></span>}
              <span className="shrink-0 font-medium tabular-nums text-[var(--ink-secondary)]">{Math.round((seg.value / total) * 100)}%</span>
            </Legend>
          ))}
        </div>
      )}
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
    "min-w-0 rounded-[var(--radius-slot)] bg-[var(--slot)]/75 px-3.5 py-2.5 text-left motion-safe:transition-colors",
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
