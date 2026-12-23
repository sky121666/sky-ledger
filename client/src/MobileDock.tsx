import { useRef, type MouseEvent } from "react"
import { createPortal } from "react-dom"
import { Link, NavLink, useLocation } from "react-router-dom"
import { Ellipsis, LayoutDashboard, LineChart, Plus, ReceiptText, Settings, Target, Wallet } from "lucide-react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SlidingPill, useSlidingPill } from "@/components/ui"
import { useApp } from "@/core"
import { useScrollFold } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"

const primaryLinks = [
  { path: "/", label: "首页", Icon: LayoutDashboard },
  { path: "/ledger", label: "明细", Icon: ReceiptText },
  { path: "/accounts", label: "账户", Icon: Wallet },
  { path: "/analytics", label: "统计", desktopOnly: true },
  { path: "/budgets", label: "预算", desktopOnly: true },
]

const moreLinks = [
  { path: "/analytics", label: "统计", Icon: LineChart },
  { path: "/budgets", label: "预算", Icon: Target },
  { path: "/settings", label: "设置外观", Icon: Settings },
]

export function MobileDock({ isMobile }: { isMobile: boolean }) {
  const { quick } = useApp()
  const { pathname } = useLocation()
  const navRef = useRef<HTMLElement>(null)
  const { folded, unfold } = useScrollFold(isMobile)
  const compact = isMobile && folded
  const active = [...primaryLinks, ...moreLinks].find(({ path }) => path === pathname)
  const isMoreActive = moreLinks.some(({ path }) => path === pathname)
  const pill = useSlidingPill(navRef, `${pathname}:${isMobile}:${compact}`)

  function primaryLink(item: (typeof primaryLinks)[number]) {
    if (compact || (isMobile && item.desktopOnly)) return null
    function scrollTop(event: MouseEvent<HTMLAnchorElement>) {
      if (pathname !== item.path || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" })
    }
    return (
      <NavLink
        key={item.path} to={item.path} end={item.path === "/"} onClick={scrollTop}
        className={cn("sky-nav-item no-underline", item.desktopOnly && "sky-desktop-only")}
      >
        {isMobile && item.Icon && <item.Icon aria-hidden size={19} />}
        {item.label}
      </NavLink>
    )
  }

  const navEl = (
    <nav
      ref={navRef} aria-label="主导航" className="sky-nav-group sky-main-nav"
      data-folded={compact ? "true" : undefined}
      onFocusCapture={(event) => {
        // 触屏按下时展开会把「记一笔」移出落点，导致松手后丢失点击。
        if (event.target.matches(":focus-visible")) unfold()
      }}
    >
      {!compact && <SlidingPill rect={pill} />}
      {compact ? (
        <button type="button" className="sky-nav-item" data-active="true" onClick={unfold}>
          {active?.label ?? (pathname.startsWith("/tools") ? "工具" : pathname === "/liabilities" ? "负债" : pathname === "/inventory" ? "物品" : "导航")}
        </button>
      ) : primaryLinks.slice(0, 2).map(primaryLink)}

      <Button
        variant="primary"
        size="icon"
        aria-label="记一笔"
        onClick={() => quick()}
        className="sky-mobile-only sky-mobile-quick rounded-full relative z-[1]"
      >
        <Plus size={24} />
      </Button>

      {primaryLinks.slice(2).map(primaryLink)}

      {!compact && isMobile && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            data-active={isMoreActive ? "true" : undefined}
            className="sky-nav-item"
          >
            <Ellipsis aria-hidden size={19} />
            <span>更多</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={10} className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
            {moreLinks.map(({ path, label, Icon }) => (
              <DropdownMenuItem
                key={path}
                asChild
                className="max-md:min-h-11"
              >
                <Link
                  to={path}
                  className={cn(
                    "no-underline",
                    pathname === path && "bg-[var(--slot)] text-[var(--accent-ink)]",
                  )}
                >
                  <Icon size={15} className="opacity-75" />
                  <span>{label}</span>
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </nav>
  )

  return isMobile && typeof document !== "undefined" ? createPortal(navEl, document.body) : navEl
}
