import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

export function Skeleton({ className }: { className?: string }) {
  return <div data-slot="skeleton" className={cn("skeleton-shimmer rounded-[var(--radius-card)]", className)} />
}

export function useDelayedFlag(active: boolean, delayMs = 260, minShowMs = 420) {
  const [visible, setVisible] = useState(false)
  const shownAt = useRef(0)
  useEffect(() => {
    if (active === visible) return
    const wait = active ? delayMs : Math.max(0, shownAt.current + minShowMs - Date.now())
    const timer = setTimeout(() => {
      if (active) shownAt.current = Date.now()
      setVisible(active)
    }, wait)
    return () => clearTimeout(timer)
  }, [active, visible, delayMs, minShowMs])
  return visible
}

export function useDebouncedValue<T>(value: T, delayMs = 200): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    if (value === "" || value === debounced) {
      if (value !== debounced) setDebounced(value)
      return
    }
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, debounced, delayMs])
  return value === "" ? value : debounced
}

export function RowSkeletonList({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div data-slot="row-skeleton-list" aria-hidden className={cn("skeleton-shimmer rounded-[var(--radius-card)]", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[54px] items-center gap-3">
          <div className="size-9 rounded-[var(--radius-slot)] bg-[var(--slot)]" />
          <div className="flex-1 space-y-1.5">
            <div className={cn("h-3 rounded-[var(--radius-chip)] bg-[var(--slot)]", ["w-2/5", "w-1/2", "w-1/3"][i % 3])} />
            <div className={cn("h-2 rounded-[var(--radius-chip)] bg-[var(--slot)]", i % 2 ? "w-1/4" : "w-1/3")} />
          </div>
          <div className="h-3 w-16 rounded-[var(--radius-chip)] bg-[var(--slot)]" />
        </div>
      ))}
    </div>
  )
}
