import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react"
import { AlertCircle, Check } from "lucide-react"

export function BentoLogo() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3.5" width="18" height="17" rx="5.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M9.5 3.5v17M9.5 12H21" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="15.25" cy="7.75" r="1.25" fill="currentColor" />
    </svg>
  )
}

export function useSlidingPill(
  containerRef: RefObject<HTMLElement | null>,
  key: unknown,
  selector = '[aria-pressed="true"], [aria-current="page"], .active',
) {
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const measure = () => {
      const target = root.querySelector<HTMLElement>(selector)
      if (!target || target.offsetWidth === 0) {
        setRect(null)
        return
      }
      setRect({ x: target.offsetLeft, y: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight })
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
  if (!rect) return null
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        width: rect.w + "px",
        height: rect.h + "px",
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
      }}
    />
  )
}

export function SatinCard({ children, className = "" }: { children: ReactNode; className?: string }) {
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
    if (!el || e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const b = el.getBoundingClientRect()
    const px = Math.min(1, Math.max(0, (e.clientX - b.left) / b.width))
    const py = Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))
    el.style.setProperty("--rx", ((0.5 - py) * 5).toFixed(2) + "deg")
    el.style.setProperty("--ry", ((px - 0.5) * 6).toFixed(2) + "deg")
    el.style.setProperty("--gx", (px * 100).toFixed(1) + "%")
    el.style.setProperty("--gy", (py * 100).toFixed(1) + "%")
    el.style.setProperty("--sheen", "1")
  }
  return (
    <div ref={ref} className={"satin-card " + className} onPointerMove={onMove} onPointerLeave={reset}>
      {children}
    </div>
  )
}

export function BentoSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div className="bento skeleton-grid" aria-label="加载中" aria-busy="true">
      <div className="card skeleton-card" style={{ gridColumn: compact ? "span 12" : "span 7", height: 260 }} />
      {!compact && <div className="card skeleton-card" style={{ gridColumn: "span 5", height: 260 }} />}
      <div className="card skeleton-card" style={{ gridColumn: compact ? "span 12" : "span 5", height: 220 }} />
      {!compact && <div className="card skeleton-card" style={{ gridColumn: "span 7", height: 220 }} />}
    </div>
  )
}

export function VibeToast({
  message,
  onPause,
  onResume,
}: {
  message: string
  onPause: () => void
  onResume: () => void
}) {
  const isError = /失败|错误|无效|拒绝|无法|超出|不可/.test(message)
  return (
    <div className="toast-host" role="status" aria-live="polite" aria-atomic="true">
      {message && (
        <div
          key={message}
          className={"toast" + (isError ? " is-error" : " is-done")}
          onPointerEnter={onPause}
          onPointerLeave={onResume}
          onFocus={onPause}
          onBlur={onResume}
        >
          <span className="toast-icon" aria-hidden="true">
            {isError ? <AlertCircle size={15} /> : <Check size={15} />}
          </span>
          <span className="toast-text">{message}</span>
        </div>
      )}
    </div>
  )
}
