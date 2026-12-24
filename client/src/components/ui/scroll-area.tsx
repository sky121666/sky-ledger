import { useLayoutEffect, useRef, type HTMLAttributes } from "react"
import { cn } from "@/lib/utils"

function alwaysVisible() {
  const probe = document.createElement("div")
  probe.style.cssText = "position:fixed;visibility:hidden;width:100px;height:100px;overflow:scroll;scrollbar-width:auto"
  document.body.append(probe)
  const classic = probe.offsetWidth - probe.clientWidth > 0
  probe.remove()
  return classic
}

/** Vertical native viewport. Constrain its height or max-height via className. */
export function ThinScrollArea({ children, className, tabIndex = 0, ...props }: HTMLAttributes<HTMLDivElement>) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const view = viewport.current!
    const bar = thumb.current!
    if (typeof ResizeObserver === "undefined") return
    let timeout: number
    let range = 0
    let travel = 0
    let startY = 0
    let startTop = 0
    function position() {
      const fraction = range > 0 ? Math.max(0, Math.min(1, view.scrollTop / range)) : 0
      bar.style.transform = `translateY(${fraction * travel}px)`
    }
    function measure() {
      const height = view.clientHeight
      range = view.scrollHeight - height
      const length = Math.min(height * 0.4, Math.max(24, height * height / (view.scrollHeight || 1)))
      travel = height - length
      bar.hidden = range <= 0
      bar.style.height = `${length}px`
      position()
    }
    function scroll() {
      position()
      bar.dataset.scrolling = ""
      window.clearTimeout(timeout)
      timeout = window.setTimeout(() => { delete bar.dataset.scrolling }, 800)
    }
    function start(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary) return
      event.preventDefault()
      bar.setPointerCapture(event.pointerId)
      startY = event.clientY
      startTop = view.scrollTop
    }
    function drag(event: PointerEvent) {
      if (bar.hasPointerCapture(event.pointerId) && travel > 0) {
        view.scrollTop = startTop + (event.clientY - startY) * range / travel
      }
    }
    view.dataset.scrollMode = alwaysVisible() ? "always" : "auto"
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    observer.observe(content.current!)
    measure()
    view.addEventListener("scroll", scroll, { passive: true })
    bar.addEventListener("pointerdown", start)
    bar.addEventListener("pointermove", drag)
    return () => {
      observer.disconnect()
      window.clearTimeout(timeout)
      view.removeEventListener("scroll", scroll)
      bar.removeEventListener("pointerdown", start)
      bar.removeEventListener("pointermove", drag)
    }
  }, [])

  return (
    <div {...props} ref={viewport} tabIndex={tabIndex} className={cn("sky-thin-scroll overflow-y-auto", className)}>
      <div aria-hidden className="sticky top-0 z-10 h-0">
        <div ref={thumb} hidden className="sky-scroll-thumb" />
      </div>
      <div ref={content} className="flow-root">{children}</div>
    </div>
  )
}
