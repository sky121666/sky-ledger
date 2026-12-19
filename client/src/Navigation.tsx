import { useEffect, useRef, useState } from "react"
import { Link, NavLink, useLocation } from "react-router-dom"
import {
  ChevronDown,
  CreditCard,
  Eye,
  EyeOff,
  LineChart,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  Sun,
  Target,
} from "lucide-react"
import { BrandMark } from "@/components/bento"
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SlidingPill,
  buttonVariants,
  useSlidingPill,
} from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"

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
  { path: "/liabilities", label: "负债借贷", Icon: CreditCard, mobileOnly: false },
  { path: "/inventory", label: "物品药箱", Icon: Package, mobileOnly: false },
  { path: "/settings", label: "设置外观", Icon: Settings, mobileOnly: true },
]

const desktopMorePaths = new Set(["/liabilities", "/inventory"])
const mobileMorePaths = new Set(["/analytics", "/budgets", "/liabilities", "/inventory", "/settings"])
const moreLabels: Record<string, string> = {
  "/liabilities": "负债",
  "/inventory": "物品",
}

function useIsMobile() {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const onChange = (e: MediaQueryListEvent) => setMobile(e.matches)
    setMobile(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return mobile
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
  const isMoreActive = (isMobile ? mobileMorePaths : desktopMorePaths).has(pathname)
  const pill = useSlidingPill(navRef, `${pathname}:${prefs.nav_mode}:${isMobile}`)

  return (
    <div className="sky-header-wrap">
      <div className="sky-header">
        <Link to="/" className="inline-flex min-w-0 items-center text-[var(--ink)] no-underline">
          <BrandMark />
        </Link>

        <nav ref={navRef} aria-label="主导航" className="sky-nav-group sky-main-nav">
          <SlidingPill rect={pill} />
          {primaryLinks.slice(0, 2).map((item) => (
            <NavLink key={item.path} to={item.path} end={item.path === "/"} className="sky-nav-item no-underline">
              {item.label}
            </NavLink>
          ))}

          <Button
            variant="primary"
            size="icon"
            aria-label="记一笔"
            onClick={() => quick()}
            className="sky-mobile-only sky-mobile-quick relative z-[1]"
          >
            <Plus size={20} />
          </Button>

          {primaryLinks.slice(2).map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={cn("sky-nav-item no-underline", item.desktopOnly && "sky-desktop-only")}
            >
              {item.label}
            </NavLink>
          ))}

          <DropdownMenu>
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
            <DropdownMenuContent align="end" sideOffset={10}>
              {moreLinks.map(({ path, label, Icon, mobileOnly }) => (
                <DropdownMenuItem
                  key={path}
                  asChild
                  className={cn(mobileOnly && "sky-mobile-only")}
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
        </nav>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="icon"
            size="icon"
            aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"}
            onClick={() => update({ hide_amounts: !prefs.hide_amounts })}
          >
            {prefs.hide_amounts ? <EyeOff size={17} /> : <Eye size={17} />}
          </Button>
          <Button
            variant="icon"
            size="icon"
            aria-label="切换明暗"
            onClick={() => update({ color_mode: dark ? "light" : "dark" })}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </Button>
          {onOpenCommand && (
            <Button
              variant="icon"
              size="icon"
              aria-label="搜索与命令面板"
              title="⌘K"
              onClick={onOpenCommand}
              className="sky-desktop-only"
            >
              <Search size={17} />
            </Button>
          )}
          <Link
            to="/settings"
            aria-label="设置与外观"
            className={cn(
              buttonVariants({ variant: "icon", size: "icon" }),
              "sky-desktop-only no-underline",
              pathname === "/settings" && "bg-[var(--slot)] text-[var(--ink)]",
            )}
          >
            <Settings size={17} />
          </Link>
          <Button
            variant="primary"
            size="md"
            title="⌘K"
            onClick={() => quick()}
            className="sky-desktop-only ml-1"
          >
            <Plus size={16} />
            <span>记一笔</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
