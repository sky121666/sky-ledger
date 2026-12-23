import { useRef, type PointerEvent, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export function SatinCard({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const reset = () => {
    const el = ref.current
    if (!el) return
    el.style.setProperty("--rx", "0deg")
    el.style.setProperty("--ry", "0deg")
    el.style.setProperty("--sheen", "0")
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el || e.pointerType !== "mouse" || !matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return
    const b = el.getBoundingClientRect()
    const px = Math.min(1, Math.max(0, (e.clientX - b.left) / b.width))
    const py = Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))
    el.style.setProperty("--rx", `${((0.5 - py) * 5).toFixed(2)}deg`)
    el.style.setProperty("--ry", `${((px - 0.5) * 6).toFixed(2)}deg`)
    el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`)
    el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`)
    el.style.setProperty("--sheen", "1")
  }
  return (
    <div ref={ref} className={cn("satin-card rounded-[var(--radius-slot)] bg-[var(--slot)]", className)} onPointerMove={onMove} onPointerLeave={reset}>
      {children}
    </div>
  )
}
