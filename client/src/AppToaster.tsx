import { useEffect, useState } from "react"
import { Toaster } from "sonner"
import { useIsMobile } from "@/lib/useScrollFold"

const toastClass =
  "rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-pop)] text-[13.5px] font-medium"

export function AppToaster() {
  const mobile = useIsMobile()
  const [keyboardInset, setKeyboardInset] = useState(0)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!mobile || !viewport) return
    const update = () => setKeyboardInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop))
    update()
    viewport.addEventListener("resize", update)
    viewport.addEventListener("scroll", update)
    return () => {
      viewport.removeEventListener("resize", update)
      viewport.removeEventListener("scroll", update)
    }
  }, [mobile])

  // 底部导航高 56px，距安全区 12px，再留 12px。Sonner 自身的移动断点仅到 600px。
  const offset = {
    top: mobile ? "calc(env(safe-area-inset-top) + 12px)" : "calc(env(safe-area-inset-top) + 64px)",
    bottom: `calc(env(safe-area-inset-bottom) + ${80 + keyboardInset}px)`,
    left: 12, right: 12,
  }
  return (
    <Toaster
      position={mobile ? "bottom-center" : "top-center"}
      offset={offset} mobileOffset={offset}
      style={{ pointerEvents: "none" }}
      toastOptions={{ className: toastClass }}
    />
  )
}
