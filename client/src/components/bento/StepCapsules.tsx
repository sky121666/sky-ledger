import { cn } from "@/lib/utils"

const STEP_BG = { accent: "bg-[var(--accent)]", warn: "bg-[var(--warn)]", danger: "bg-[var(--danger)]" } as const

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
