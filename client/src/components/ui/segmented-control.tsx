import { motion } from "motion/react"
import { useId, useLayoutEffect, useState, type RefObject } from "react"
import { cn } from "@/lib/utils"

export function useSlidingPill(
  containerRef: RefObject<HTMLElement | null>,
  key: unknown,
  selector = '[aria-pressed="true"], [aria-current="page"], [data-active="true"]',
) {
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const measure = () => {
      const target =
        Array.from(root.querySelectorAll<HTMLElement>(selector)).find((el) => el.offsetWidth > 0) ?? null
      const next = target
        ? { x: target.offsetLeft, y: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight }
        : null
      setRect((prev) =>
        !next
          ? prev === null ? prev : null
          : prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h
            ? prev
            : next,
      )
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    const target = root.querySelector<HTMLElement>(selector)
    if (target) observer.observe(target)
    return () => {
      observer.disconnect()
    }
  }, [containerRef, key, selector])
  return rect
}

export function SlidingPill({
  rect,
  className = "sliding-pill",
}: {
  rect: { x: number; y: number; w: number; h: number } | null
  className?: string
}) {
  const measured = rect !== null
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    if (!measured) {
      setReady(false)
      return
    }
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [measured])
  if (!rect) return null
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        transition: ready ? undefined : "none",
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
      }}
    />
  )
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  items,
  counts,
  className,
}: {
  value: T
  onChange: (value: T) => void
  items: Record<T, string>
  counts?: Partial<Record<T, number>>
  className?: string
}) {
  const pid = useId()
  return (
    <div className={cn("sky-nav-group sky-segmented flex-wrap", className)}>
      {(Object.entries(items) as Array<[T, string]>).map(([id, label]) => (
        <button
          type="button"
          key={id}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className="sky-nav-item relative motion-safe:active:scale-[0.97] transition-[color,scale] duration-150 ease-[var(--ease-out-strong)]"
        >
          {value === id && (
            <motion.span
              aria-hidden="true"
              className="sliding-pill inset-0"
              layoutId={`seg-${pid}`}
              transition={{ type: "spring", stiffness: 500, damping: 38, mass: 0.7 }}
            />
          )}
          <span className="relative z-[1]">{label}</span>
          {typeof counts?.[id] === "number" && (
            <span className="relative z-[1] rounded-[var(--radius-chip)] bg-black/5 px-1.5 py-px text-[11px] font-semibold tabular-nums dark:bg-white/10">
              {counts[id]}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
