import { useEffect, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import { Eye, EyeOff, Moon, Plus, Search, Settings, Sun } from "lucide-react"
import { BrandMark, SyncStatusPill } from "@/components/bento"
import { NotificationBellButton } from "@/features/aiInbox"
import { LocalSyncPill } from "@/features/settings"
import { Button, Tip, buttonVariants } from "@/components/ui"
import { useApp } from "@/core"
import { useIsMobile, useIsRailViewport } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { mobile, native } from "@/platform/bookSession"
import { useUpdateStatus } from "@/platform/updateChecker"
import { RailSidebar } from "./RailSidebar"
import { MobileDock } from "./MobileDock"
import { MoreMenu } from "./MoreMenu"
import { BookSwitcher } from "./BookSwitcher"

export function Navigation({
  dark,
  onOpenCommand,
}: {
  dark: boolean
  onOpenCommand?: () => void
}) {
  const { prefs, update, quick } = useApp()
  const { pathname } = useLocation()
  const { hasVisibleUpdate } = useUpdateStatus()
  const isMobile = useIsMobile()
  const isRail = useIsRailViewport() && prefs.nav_mode === "rail"
  const overlay = native && !mobile && navigator.userAgent.includes("Macintosh")
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    if (isRail) return
    const onScroll = () => setScrolled(window.scrollY > 6)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [isRail])

  if (isRail) return <RailSidebar overlay={overlay} dark={dark} onOpenCommand={onOpenCommand} />

  return (
    <div className="sky-header-wrap" data-scrolled={scrolled || undefined} data-overlay={overlay || undefined}>
      <div className="sky-header">
        <div className="sky-header-left flex min-w-0 items-center gap-2 max-md:gap-1.5">
          <Link to="/" aria-label={prefs.brand_title} className="inline-flex min-w-0 items-center overflow-hidden text-[var(--ink)] no-underline rounded-[var(--radius-chip)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] motion-safe:active:scale-[0.985] transition-transform">
            <BrandMark className="min-w-0" />
          </Link>
          <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--edge-strong)]/80 max-md:hidden" />
          <BookSwitcher />
        </div>

        <MobileDock isMobile={isMobile} />

        <div className="sky-header-right flex shrink-0 items-center gap-1.5 max-md:gap-0.5">
          <LocalSyncPill />
          <SyncStatusPill />
          {onOpenCommand && (
            <Tip label="搜索与命令面板" shortcut="⌘K">
              <button
                type="button"
                aria-label="搜索与命令面板"
                onClick={onOpenCommand}
                className="sky-desktop-only inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--slot)]/55 px-2.5 text-[12px] font-medium text-[var(--muted)] transition-[background-color,border-color,color,scale] duration-150 [@media(hover:hover)]:hover:border-[var(--edge-strong)] [@media(hover:hover)]:hover:bg-[var(--slot)] [@media(hover:hover)]:hover:text-[var(--ink)] motion-safe:active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none max-lg:w-8 max-lg:justify-center max-lg:px-0"
              >
                <Search size={14} className="shrink-0" />
                <span className="max-xl:hidden">搜索</span>
                <kbd className="max-lg:hidden rounded-[5px] border border-[var(--edge)] bg-[var(--card)] px-1 py-px font-sans text-[10.5px] font-medium leading-tight text-[var(--muted)]">⌘K</kbd>
              </button>
            </Tip>
          )}
          <div className="flex items-center gap-0.5">
            <NotificationBellButton className="max-md:h-10 max-md:w-10" />
            <Tip label={prefs.hide_amounts ? "显示金额" : "隐藏金额"}>
              <Button variant="icon" size="icon-sm" className="h-8 w-8 rounded-[var(--radius-chip)] max-md:h-10 max-md:w-10" aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"} onClick={() => update({ hide_amounts: !prefs.hide_amounts })}>
                {prefs.hide_amounts ? <EyeOff size={16} /> : <Eye size={16} />}
              </Button>
            </Tip>
            <Tip label="切换明暗">
              <Button variant="icon" size="icon-sm" className="sky-desktop-only max-lg:hidden h-8 w-8 rounded-[var(--radius-chip)]" aria-label="切换明暗" onClick={() => update({ color_mode: dark ? "light" : "dark" })}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </Button>
            </Tip>
            <MoreMenu isMobile={isMobile} dark={dark} />
            <Tip label="设置与外观">
              <Link
                to="/settings"
                aria-label="设置与外观"
                aria-current={pathname === "/settings" ? "page" : undefined}
                className={cn(buttonVariants({ variant: "icon", size: "icon-sm" }), "sky-desktop-only relative h-8 w-8 rounded-[var(--radius-chip)] no-underline", pathname === "/settings" && "bg-[var(--slot)] text-[var(--ink)] ring-1 ring-inset ring-[var(--edge)]")}
              >
                <Settings size={16} />
                {hasVisibleUpdate && <span aria-label="有新版本" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[var(--accent)]" />}
              </Link>
            </Tip>
          </div>
          <span aria-hidden className="sky-desktop-only mx-0.5 h-3.5 w-px shrink-0 bg-[var(--edge)]" />
          <Tip label="快速记一笔" shortcut="N">
            <Button variant="primary" size="sm" onClick={() => quick()} className="sky-desktop-only h-8 rounded-[var(--radius-slot)] px-3 text-[13px]">
              <Plus size={15} strokeWidth={2} /><span>记一笔</span>
            </Button>
          </Tip>
        </div>
      </div>
    </div>
  )
}
