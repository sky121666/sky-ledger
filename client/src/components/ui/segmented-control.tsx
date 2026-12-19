import { useLayoutEffect, useRef, useState, type RefObject } from "react"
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
    const frame = requestAnimationFrame(measure)
    if (typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(frame)
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    const target = root.querySelector<HTMLElement>(selector)
    if (target) observer.observe(target)
    return () => {
      cancelAnimationFrame(frame)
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
  const pillRef = useRef<HTMLSpanElement>(null)
  const prevRectRef = useRef(rect)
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
  useLayoutEffect(() => {
    const prev = prevRectRef.current
    const el = pillRef.current
    if (
      ready && rect && prev && el &&
      Math.abs(rect.x - prev.x) > 4 && rect.y === prev.y &&
      typeof el.animate === "function" &&
      !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      const stretch = Math.min(1.16, 1 + Math.abs(rect.x - prev.x) / 850)
      el.animate(
        [
          { transform: `translate3d(${prev.x}px, ${prev.y}px, 0) scaleX(1) scaleY(1)` },
          { transform: `translate3d(${(prev.x + rect.x) / 2}px, ${rect.y}px, 0) scaleX(${stretch.toFixed(3)}) scaleY(0.95)`, offset: 0.42 },
          { transform: `translate3d(${rect.x}px, ${rect.y}px, 0) scaleX(1) scaleY(1)` },
        ],
        { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      )
    }
    prevRectRef.current = rect
  }, [ready, rect])
  if (!rect) return null
  return (
    <span
      ref={pillRef}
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
  const ref = useRef<HTMLDivElement>(null)
  const rect = useSlidingPill(ref, `${value}:${Object.keys(items).length}`, '[aria-pressed="true"]')
  return (
    <div ref={ref} className={cn("sky-nav-group flex-wrap", className)}>
      <SlidingPill rect={rect} />
      {(Object.entries(items) as Array<[T, string]>).map(([id, label]) => (
        <button
          type="button"
          key={id}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className="sky-nav-item"
        >
          <span>{label}</span>
          {typeof counts?.[id] === "number" && (
            <span className="rounded-full bg-black/5 px-1.5 py-px text-[11px] font-semibold tabular-nums dark:bg-white/10">
              {counts[id]}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
