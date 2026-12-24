import type { MouseEvent } from "react"
import { createPortal } from "react-dom"
import { NavLink, useLocation } from "react-router-dom"
import { LayoutDashboard, LineChart, Plus, ReceiptText, Wallet } from "lucide-react"
import { Button } from "@/components/ui"
import { useApp } from "@/core"
import { hapticTap } from "@/lib/haptics"
import { cn } from "@/lib/utils"

const press = "motion-safe:active:scale-[0.94] transition-[color,scale] duration-150 ease-[var(--ease-out-strong)]"
const navItem = cn("sky-nav-item", press)

const primaryLinks = [
  { path: "/", label: "首页", Icon: LayoutDashboard },
  { path: "/ledger", label: "明细", Icon: ReceiptText },
  { path: "/accounts", label: "账户", Icon: Wallet },
  { path: "/analytics", label: "统计", Icon: LineChart },
  { path: "/budgets", label: "预算", desktopOnly: true },
]

export function MobileDock({ isMobile }: { isMobile: boolean }) {
  const { quick } = useApp()
  const { pathname } = useLocation()

  function primaryLink(item: (typeof primaryLinks)[number]) {
    if (isMobile && item.desktopOnly) return null
    function scrollTop(event: MouseEvent<HTMLAnchorElement>) {
      hapticTap("light")
      if (pathname !== item.path || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" })
    }
    return (
      <NavLink
        key={item.path} to={item.path} end={item.path === "/"} onClick={scrollTop}
        className={cn(navItem, "no-underline", item.desktopOnly && "sky-desktop-only")}
      >
        {({ isActive }) => (
          <>
            <span aria-hidden className={cn(
              "sky-dock-pill pointer-events-none absolute inset-0 rounded-[inherit] motion-safe:transition-opacity duration-150",
              isActive ? "opacity-100" : "opacity-0",
            )} />
            {isMobile && item.Icon && <item.Icon aria-hidden size={18} strokeWidth={isActive ? 2 : 1.75} className="relative z-[1]" />}
            <span className="relative z-[1]">{item.label}</span>
          </>
        )}
      </NavLink>
    )
  }

  const navEl = (
    <nav aria-label="主导航" className="sky-nav-group sky-main-nav">
      {primaryLinks.slice(0, 2).map(primaryLink)}

      <Button
        variant="primary"
        size="icon"
        aria-label="记一笔"
        onClick={() => {
          hapticTap("medium")
          quick()
        }}
        className="sky-mobile-only sky-mobile-quick relative z-[1] motion-safe:active:scale-[0.94]"
      >
        <Plus size={20} strokeWidth={2.2} />
      </Button>

      {primaryLinks.slice(2).map(primaryLink)}
    </nav>
  )

  return isMobile && typeof document !== "undefined" ? createPortal(navEl, document.body) : navEl
}
