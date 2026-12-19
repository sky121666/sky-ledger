import { useEffect, useRef, useState } from "react"

const EXP_NORM = 1 - Math.exp(-5.2)

function easeExpOut(t: number): number {
  return (1 - Math.exp(-5.2 * t)) / EXP_NORM
}

export function AiHalo({ trigger }: { trigger: number }) {
  const [doneSeq, setDoneSeq] = useState(0)
  const ringRef = useRef<HTMLDivElement>(null)
  const washRef = useRef<HTMLDivElement>(null)
  const active = trigger > 0 && trigger !== doneSeq

  useEffect(() => {
    if (trigger <= 0) return
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const duration = reduced ? 450 : 950
    const start = performance.now()
    let rafId = 0

    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration))
      const wash = washRef.current
      const ring = ringRef.current

      if (reduced) {
        if (ring) ring.style.opacity = "0"
        if (wash) {
          wash.style.opacity = String(Math.sin(t * Math.PI) * 0.45)
        }
      } else {
        const e = easeExpOut(t)
        const washOpacity = t < 0.16 ? (t / 0.16) * 0.9 : Math.pow(1 - (t - 0.16) / 0.84, 1.8) * 0.9
        const ringFade = t < 0.1 ? t / 0.1 : Math.pow(1 - (t - 0.1) / 0.9, 1.75)
        if (wash) {
          wash.style.opacity = String(Math.max(0, washOpacity))
        }
        if (ring) {
          ring.style.opacity = String(Math.max(0, ringFade * 0.85))
          ring.style.transform = `translate(-50%, -50%) scale(${0.18 + e * 1.65})`
        }
      }

      if (t < 1) {
        rafId = requestAnimationFrame(step)
      } else {
        setDoneSeq(trigger)
      }
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [trigger])

  if (!active) return null

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]"
    >
      <div
        ref={washRef}
        className="absolute inset-0 opacity-0"
        style={{
          background:
            "radial-gradient(120% 105% at 16% 0%, color-mix(in srgb, var(--accent) 18%, transparent) 0%, color-mix(in srgb, var(--accent) 6%, transparent) 46%, transparent 74%)",
        }}
      />
      <div
        ref={ringRef}
        className="absolute top-1/2 left-1/2 aspect-square w-[max(140%,240px)] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0"
        style={{
          border: "1.5px solid color-mix(in srgb, color-mix(in srgb, var(--accent) 82%, white 18%) 48%, transparent)",
          background:
            "radial-gradient(circle, transparent 58%, color-mix(in srgb, color-mix(in srgb, var(--accent) 78%, white 22%) 18%, transparent) 69%, transparent 74%)",
          boxShadow:
            "0 0 24px 2px color-mix(in srgb, var(--accent) 26%, transparent), inset 0 0 18px color-mix(in srgb, color-mix(in srgb, var(--accent) 75%, white 25%) 16%, transparent)",
          willChange: "transform, opacity",
        }}
      />
    </div>
  )
}
