import { useLayoutEffect, useRef } from "react"
import { cn } from "@/lib/utils"

export function VerticalIndicator({ selection, collapsed = false }: { selection: string; collapsed?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const placed = useRef(false)
  useLayoutEffect(() => {
    const marker = ref.current
    const container = marker?.parentElement
    if (!marker || !container) return
    const active = container.querySelector<HTMLElement>('[aria-current="page"]')
    if (!active) {
      placed.current = false
      marker.style.opacity = "0"
      return
    }
    const measure = () => {
      const row = active.getBoundingClientRect()
      const top = row.top - container.getBoundingClientRect().top + container.scrollTop
      const firstPlacement = !placed.current && row.height > 0
      if (firstPlacement) marker.style.transition = "none"
      marker.style.transform = `translateY(${top}px)`
      marker.style.height = `${row.height}px`
      marker.style.opacity = row.height ? "1" : "0"
      if (firstPlacement) {
        void marker.offsetHeight
        marker.style.transition = ""
        placed.current = true
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    observer.observe(active)
    return () => observer.disconnect()
  }, [selection, collapsed])
  return <span aria-hidden ref={ref} className={cn(
    "pointer-events-none absolute inset-x-0 top-0 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] opacity-0 shadow-[var(--shadow-card)] motion-safe:transition-[transform,height,opacity] motion-safe:duration-200",
    collapsed && "mx-auto w-10",
  )} />
}
