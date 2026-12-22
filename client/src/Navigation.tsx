import { useRef, type MouseEvent } from "react"
import { createPortal } from "react-dom"
import { Link, NavLink, useLocation } from "react-router-dom"
import {
  ChevronDown, CreditCard, Eye, EyeOff,
  LayoutGrid, LineChart,
  Moon, Package, Plus,
  Search,
  Settings,
  Sun,
  Target,
} from "lucide-react"
import { BrandMark, SyncStatusPill } from "@/components/bento"
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SlidingPill,
  Tip,
  buttonVariants,
  useSlidingPill,
} from "@/components/ui"
import { useApp } from "@/core"
import { useIsMobile, useIsRailViewport, useScrollFold } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { RailSidebar } from "./RailSidebar"
import { hub, tools } from "@/tools/catalog"

const primaryLinks = [
  { path: "/", label: "首页" },
  { path: "/ledger", label: "明细" },
  { path: "/accounts", label: "账户" },
  { path: "/analytics", label: "统计", desktopOnly: true },
  { path: "/budgets", label: "预算", desktopOnly: true },
]

const moreLinks = [
  { path: "/analytics", label: "统计", Icon: LineChart, mobileOnly: true },
  { path: "/budgets", label: "预算", Icon: Target, mobileOnly: true },
  ...(tools.length ? [{ ...hub, Icon: LayoutGrid, mobileOnly: false }] : []),
  { path: "/liabilities", label: "负债借贷", Icon: CreditCard, mobileOnly: false },
  { path: "/inventory", label: "物品药箱", Icon: Package, mobileOnly: false },
  { path: "/settings", label: "设置外观", Icon: Settings, mobileOnly: true },
]

const moreLabels: Record<string, string> = {
  "/liabilities": "负债",
  "/inventory": "物品",
}

export function Navigation({
  dark,
  onOpenCommand,
}: {
  dark: boolean
  onOpenCommand?: () => void
}) {
  const { prefs, update, quick } = useApp()
  const { pathname } = useLocation()
  const navRef = useRef<HTMLElement>(null)
  const isMobile = useIsMobile()
  const isRail = useIsRailViewport() && prefs.nav_mode === "rail"
  const { folded, unfold } = useScrollFold(isMobile)
  const compact = isMobile && folded
  const activePath = pathname.startsWith(`${hub.path}/`) ? hub.path : pathname
  const active = [...primaryLinks, ...moreLinks].find(({ path }) => path === activePath)
  const isMoreActive = moreLinks.some(({ path, mobileOnly }) => path === activePath && (isMobile || !mobileOnly))
  const pill = useSlidingPill(navRef, `${pathname}:${isRail}:${isMobile}:${compact}`)

  if (isRail) return <RailSidebar dark={dark} onOpenCommand={onOpenCommand} />

  function primaryLink(item: (typeof primaryLinks)[number]) {
    if (compact) return null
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
          {active?.label ?? "更多"}
        </button>
      ) : primaryLinks.slice(0, 2).map(primaryLink)}

      <Button
        variant="primary"
        size="icon"
        aria-label="记一笔"
        onClick={() => quick()}
        className="sky-mobile-only sky-mobile-quick relative z-[1]"
      >
        <Plus size={20} />
      </Button>

      {primaryLinks.slice(2).map(primaryLink)}

      {!compact && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            data-active={isMoreActive ? "true" : undefined}
            className="sky-nav-item"
          >
            <span>更多</span>
            {moreLabels[pathname] && (
              <span className="max-md:hidden text-[var(--muted)]">· {moreLabels[pathname]}</span>
            )}
            <ChevronDown size={14} className="opacity-70" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={10} className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
            {moreLinks.filter(({ mobileOnly }) => isMobile || !mobileOnly).map(({ path, label, Icon }) => (
              <DropdownMenuItem
                key={path}
                asChild
                className="max-md:min-h-11"
              >
                <Link
                  to={path}
                  className={cn(
                    "no-underline",
                    activePath === path && "bg-[var(--slot)] text-[var(--accent-ink)]",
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

  return (
    <div className="sky-header-wrap">
      <div className="sky-header">
        <Link to="/" className="inline-flex min-w-0 items-center text-[var(--ink)] no-underline">
          <BrandMark />
        </Link>

        {isMobile && typeof document !== "undefined" ? createPortal(navEl, document.body) : navEl}

        <div className="flex items-center gap-2">
          <SyncStatusPill />
          <div className="flex items-center gap-0.5 rounded-full border border-[var(--edge)] bg-[var(--slot)]/65 p-0.5">
            <Tip label={prefs.hide_amounts ? "显示金额" : "隐藏金额"}>
              <Button variant="icon" size="icon-sm" className="h-8 w-8 max-md:h-9 max-md:w-9" aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"} onClick={() => update({ hide_amounts: !prefs.hide_amounts })}>
                {prefs.hide_amounts ? <EyeOff size={16} /> : <Eye size={16} />}
              </Button>
            </Tip>
            <Tip label="切换明暗">
              <Button variant="icon" size="icon-sm" className="h-8 w-8 max-md:h-9 max-md:w-9" aria-label="切换明暗" onClick={() => update({ color_mode: dark ? "light" : "dark" })}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </Button>
            </Tip>
            {onOpenCommand && (
              <Tip label="搜索与命令面板" shortcut="⌘K">
                <Button variant="icon" size="icon-sm" className="sky-desktop-only h-8 w-8" aria-label="搜索与命令面板" onClick={onOpenCommand}>
                  <Search size={16} />
                </Button>
              </Tip>
            )}
            <Tip label="设置与外观">
              <Link
                to="/settings"
                aria-label="设置与外观"
                className={cn(buttonVariants({ variant: "icon", size: "icon-sm" }), "sky-desktop-only h-8 w-8 no-underline", pathname === "/settings" && "bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-key)]")}
              >
                <Settings size={16} />
              </Link>
            </Tip>
          </div>
          <Tip label="快速记一笔" shortcut="N">
            <Button variant="primary" size="md" onClick={() => quick()} className="sky-desktop-only">
              <Plus size={16} /><span>记一笔</span>
            </Button>
          </Tip>
        </div>
      </div>
    </div>
  )
}
