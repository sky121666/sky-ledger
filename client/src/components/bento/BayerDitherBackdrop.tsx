import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const

export function BayerDitherBackdrop({
  variant = "cover",
  className,
}: {
  variant?: "cover" | "auth"
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(1, Math.round(rect.width))
      const h = Math.max(1, Math.round(rect.height))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      ctx.clearRect(0, 0, w, h)
      const rootStyle = getComputedStyle(document.documentElement)
      const dark = document.documentElement.dataset.dark === "true"
      const accent = rootStyle.getPropertyValue("--accent").trim() || "#0f766e"
      const ink = rootStyle.getPropertyValue("--ink").trim() || "#0f172a"
      ctx.fillStyle = variant === "cover" ? accent : ink
      ctx.globalAlpha = variant === "cover" ? (dark ? 0.19 : 0.13) : dark ? 0.06 : 0.042

      const cell = variant === "cover" ? 4 : 5
      const dot = cell - 1
      for (let y = 0; y < h; y += cell) {
        const ny = y / h
        const gy = (y / cell) & 3
        for (let x = 0; x < w; x += cell) {
          const nx = x / w
          let field = 0
          if (variant === "cover") {
            field = Math.max(0, Math.min(1, nx * 0.78 + (1 - ny) * 0.56 - 0.34))
          } else {
            const dx = (nx - 0.5) * 2
            const dy = (ny - 0.5) * 2
            const edge = Math.sqrt(dx * dx + dy * dy)
            field = Math.max(0, Math.min(1, (edge - 0.52) * 0.9))
          }
          const threshold = (BAYER_4X4[gy][(x / cell) & 3] + 0.5) / 16
          if (field > threshold) ctx.fillRect(x, y, dot, dot)
        }
      }
      ctx.globalAlpha = 1
    }

    draw()
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null
    resize?.observe(canvas)
    const theme = typeof MutationObserver !== "undefined" ? new MutationObserver(draw) : null
    theme?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-dark", "data-theme", "data-accent", "style"],
    })
    return () => {
      resize?.disconnect()
      theme?.disconnect()
    }
  }, [variant])

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-dither-variant={variant}
      className={cn("pointer-events-none select-none", className)}
    />
  )
}
