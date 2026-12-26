import { useRef, type MouseEvent } from "react"
import { createPortal } from "react-dom"
import { NavLink, useLocation } from "react-router-dom"
import { ArrowUp, LayoutDashboard, LineChart, Plus, ReceiptText, Wallet } from "lucide-react"
import { Button, SlidingPill, useSlidingPill } from "@/components/ui"
import { useApp } from "@/core"
import { hapticTap } from "@/lib/haptics"
import { useScrollDirectionFold } from "@/lib/useScrollFold"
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
  const navRef = useRef<HTMLElement>(null)
  const pillRect = useSlidingPill(navRef, `${pathname}:${isMobile}`, '[aria-current="page"]')
  const folded = useScrollDirectionFold(isMobile, pathname)

  function scrollWindowTop() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" })
  }

  function primaryLink(item: (typeof primaryLinks)[number]) {
    if (isMobile && item.desktopOnly) return null
    function scrollTop(event: MouseEvent<HTMLAnchorElement>) {
      hapticTap("light")
      if (pathname !== item.path || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      scrollWindowTop()
    }
    return (
      <NavLink
        key={item.path} to={item.path} end={item.path === "/"} onClick={scrollTop}
        className={cn(navItem, "no-underline", item.desktopOnly && "sky-desktop-only")}
      >
        {({ isActive }) => (
          <>
            {isMobile && item.Icon && <item.Icon aria-hidden size={18} strokeWidth={isActive ? 2 : 1.75} className="relative z-[1]" />}
            <span className="relative z-[1]">{item.label}</span>
          </>
        )}
      </NavLink>
    )
  }

  const navEl = (
    <>
      {isMobile && !folded && <div aria-hidden="true" className="sky-dock-fade" />}
      <nav ref={navRef} aria-label="主导航" data-folded={folded || undefined} className="sky-nav-group sky-main-nav">
        <SlidingPill rect={pillRect} className="sliding-pill sky-dock-pill" />
        {primaryLinks.slice(0, 2).map(primaryLink)}
        {!folded && (
          <Button
            variant="primary"
            size="icon"
            aria-label="记一笔"
            onClick={() => { hapticTap("medium"); quick() }}
            className="sky-mobile-only sky-mobile-quick relative z-[1] motion-safe:active:scale-[0.94]"
          >
            <Plus size={20} strokeWidth={2.2} />
          </Button>
        )}
        {folded && <span aria-hidden className="sky-mobile-only size-11" />}
        {primaryLinks.slice(2).map(primaryLink)}
      </nav>
      {isMobile && folded && (
        <div className="sky-dock-mini">
          <Button variant="icon" size="icon-sm" aria-label="返回顶部" className="sky-dock-mini-top motion-safe:active:scale-[0.94]" onClick={() => { hapticTap("light"); scrollWindowTop() }}>
            <ArrowUp size={16} strokeWidth={1.85} />
          </Button>
          <Button variant="primary" size="icon-sm" aria-label="记一笔" className="sky-dock-mini-quick motion-safe:active:scale-[0.94]" onClick={() => { hapticTap("medium"); quick() }}>
            <Plus size={19} strokeWidth={2.2} />
          </Button>
        </div>
      )}
    </>
  )

  return isMobile && typeof document !== "undefined" ? createPortal(navEl, document.body) : navEl
}
