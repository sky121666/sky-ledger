import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { hapticTap } from "@/lib/haptics"

const threshold = 64
function canPull() {
  return window.scrollY <= 0 && !document.querySelector(
    '[role="dialog"]:not([hidden],[aria-hidden="true"],[data-state="closed"]), [data-vaul-drawer][data-state="open"]',
  )
}

export function PullToRefresh() {
  const queryClient = useQueryClient()
  const [distance, setDistance] = useState(0)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    if (!window.matchMedia?.("(pointer: coarse)")?.matches) return
    let origin: Touch | undefined
    let pull = 0
    let busy = false

    function cancel() {
      origin = undefined
      pull = 0
      setDistance(0)
    }

    function start(event: TouchEvent) {
      cancel()
      if (!busy && event.touches.length === 1 && canPull()) origin = event.touches[0]
    }

    function move(event: TouchEvent) {
      if (!origin) return
      if (event.touches.length !== 1 || !canPull()) return cancel()
      const touch = event.touches[0]
      const dy = touch.clientY - origin.clientY
      if (dy <= Math.abs(touch.clientX - origin.clientX)) return cancel()
      if (event.cancelable) event.preventDefault()
      pull = dy
      setDistance(Math.min(dy, 96))
    }

    async function end() {
      const refresh = pull > threshold && canPull()
      cancel()
      if (!refresh) return
      busy = true
      setSyncing(true)
      hapticTap("medium")
      try {
        await queryClient.invalidateQueries({ refetchType: "active" })
      } finally {
        busy = false
        setSyncing(false)
      }
    }

    window.addEventListener("touchstart", start, { passive: true })
    window.addEventListener("touchmove", move, { passive: false })
    window.addEventListener("touchend", end)
    window.addEventListener("touchcancel", cancel)
    return () => {
      window.removeEventListener("touchstart", start)
      window.removeEventListener("touchmove", move)
      window.removeEventListener("touchend", end)
      window.removeEventListener("touchcancel", cancel)
    }
  }, [queryClient])

  if (!distance && !syncing) return null
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 z-50 flex justify-center"
      style={{ top: `calc(env(safe-area-inset-top, 0px) + ${syncing || reduced ? 24 : distance / 2}px)` }}>
      <span className="flex items-center gap-2 rounded-full border border-[var(--edge)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--ink)] shadow-sm">
        <RefreshCw aria-hidden size={14} strokeWidth={1.75} className={syncing ? "motion-safe:animate-spin" : undefined} />
        {syncing ? "正在同步…" : distance > threshold ? "松手刷新" : "下拉刷新"}
      </span>
    </div>
  )
}
