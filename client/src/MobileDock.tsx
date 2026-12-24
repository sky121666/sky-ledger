import { motion } from "motion/react"
import type { MouseEvent } from "react"
import { createPortal } from "react-dom"
import { Link, NavLink, useLocation } from "react-router-dom"
import { Ellipsis, LayoutDashboard, LineChart, Plus, ReceiptText, Settings, Target, Wallet } from "lucide-react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui"
import { useApp } from "@/core"
import { useScrollFold } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"

const canLayout = typeof Element !== "undefined" && !!Element.prototype.animate
const press = "motion-safe:active:scale-[0.94] transition-[color,scale] duration-150 ease-[var(--ease-out-strong)]"
const navItem = cn("sky-nav-item", press)

function DockPill() {
  return (
    <motion.span
      aria-hidden layoutId={canLayout ? "mobile-dock-pill" : undefined}
      transition={{ type: "spring", stiffness: 520, damping: 40, mass: 0.7 }}
      className="sky-dock-pill pointer-events-none absolute inset-0 rounded-[inherit]"
    />
  )
}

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
  const { folded, unfold } = useScrollFold(isMobile)
  const compact = isMobile && folded
  const active = [...primaryLinks.filter((item) => !item.desktopOnly), ...moreLinks].find(({ path }) => path === pathname)
  const ActiveIcon = active?.Icon
  const isMoreActive = moreLinks.some(({ path }) => path === pathname)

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
        className={cn(navItem, "no-underline", item.desktopOnly && "sky-desktop-only")}
      >
        {({ isActive }) => (
          <>
            {isActive && <DockPill />}
            {isMobile && item.Icon && <item.Icon aria-hidden size={18} strokeWidth={isActive ? 2 : 1.75} className="relative z-[1]" />}
            <span className="relative z-[1]">{item.label}</span>
          </>
        )}
      </NavLink>
    )
  }

  const navEl = (
    <motion.nav
      layout={canLayout}
      transition={{ type: "spring", stiffness: 460, damping: 36, mass: 0.75 }}
      aria-label="主导航" className="sky-nav-group sky-main-nav"
      data-folded={compact ? "true" : undefined}
      onFocusCapture={(event) => {
        // 触屏按下时展开会把「记一笔」移出落点，导致松手后丢失点击。
        if (event.target.matches(":focus-visible:not(.sky-mobile-quick)")) unfold()
      }}
    >
      {compact ? (
        <button type="button" className={cn(navItem, "active:bg-[var(--slot)]")} data-active="true" onClick={unfold}>
          {ActiveIcon && <ActiveIcon aria-hidden size={16} strokeWidth={2} className="relative z-[1] shrink-0" />}
          <span className="relative z-[1]">{active?.label ?? (pathname.startsWith("/tools") ? "工具" : pathname === "/liabilities" ? "负债" : pathname === "/inventory" ? "物品" : "导航")}</span>
        </button>
      ) : primaryLinks.slice(0, 2).map(primaryLink)}

      <Button
        variant="primary"
        size="icon"
        aria-label="记一笔"
        onClick={() => quick()}
        className="sky-mobile-only sky-mobile-quick relative z-[1] motion-safe:active:scale-[0.94]"
      >
        <Plus size={compact ? 19 : 20} strokeWidth={2.2} />
      </Button>

      {primaryLinks.slice(2).map(primaryLink)}

      {!compact && isMobile && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            data-active={isMoreActive ? "true" : undefined}
            className={navItem}
          >
            {isMoreActive && <DockPill />}
            <Ellipsis aria-hidden size={18} strokeWidth={isMoreActive ? 2 : 1.75} className="relative z-[1]" />
            <span className="relative z-[1]">更多</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={10}>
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
    </motion.nav>
  )

  return isMobile && typeof document !== "undefined" ? createPortal(navEl, document.body) : navEl
}
