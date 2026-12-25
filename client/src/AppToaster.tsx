import { Toaster } from "sonner"
import { useIsMobile } from "@/lib/useScrollFold"

const toastClass =
  "rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-pop)] text-[13.5px] font-medium"

export function AppToaster() {
  const mobile = useIsMobile()
  const offset = {
    top: mobile ? "calc(var(--safe-top) + 12px)" : "calc(var(--safe-top) + 60px)",
    left: 12,
    right: 12,
  }
  return (
    <Toaster
      position="top-center"
      offset={offset}
      mobileOffset={offset}
      style={{ pointerEvents: "none" }}
      toastOptions={{ className: toastClass }}
    />
  )
}
