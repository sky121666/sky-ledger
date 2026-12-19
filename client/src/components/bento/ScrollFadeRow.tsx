import { useLayoutEffect, useRef, useState, type HTMLAttributes } from "react"
import { cn } from "@/lib/utils"

export function ScrollFadeRow({ children, className, style, ...props }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null)
  const [mask, setMask] = useState<string>()
  useLayoutEffect(() => {
    const el = ref.current!
    const update = () => {
      const left = el.scrollLeft > 0.5
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 0.5
      const start = left ? "transparent, black 18px" : "black"
      const end = right ? "black calc(100% - 18px), transparent" : "black"
      setMask(left || right ? `linear-gradient(to right, ${start}, ${end})` : undefined)
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update)
    observer?.observe(el)
    for (const child of el.children) observer?.observe(child)
    return () => {
      el.removeEventListener("scroll", update)
      observer?.disconnect()
    }
  }, [children])

  return (
    <div
      {...props}
      ref={ref}
      className={cn("scroll-none flex min-w-0 overflow-x-auto [&>*]:shrink-0", className)}
      style={{ maskImage: mask, WebkitMaskImage: mask, ...style }}
    >
      {children}
    </div>
  )
}
