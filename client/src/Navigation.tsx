import { Link, useLocation } from "react-router-dom"
import { Eye, EyeOff, Moon, Plus, Search, Settings, Sun } from "lucide-react"
import { BrandMark, SyncStatusPill } from "@/components/bento"
import { Button, Tip, buttonVariants } from "@/components/ui"
import { useApp } from "@/core"
import { useIsMobile, useIsRailViewport } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { mobile, native } from "@/platform/bookSession"
import { RailSidebar } from "./RailSidebar"
import { MobileDock } from "./MobileDock"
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
  const isMobile = useIsMobile()
  const isRail = useIsRailViewport() && prefs.nav_mode === "rail"
  const overlay = native && !mobile && navigator.userAgent.includes("Macintosh")
  if (isRail) return <RailSidebar overlay={overlay} dark={dark} onOpenCommand={onOpenCommand} />

  return (
    <div className="sky-header-wrap" data-overlay={overlay || undefined}>
      <div className="sky-header">
        <div className="flex min-w-0 items-center gap-2">
          <Link to="/" aria-label={prefs.brand_title} className="inline-flex min-w-0 items-center overflow-hidden text-[var(--ink)] no-underline">
            <BrandMark className="min-w-0" />
          </Link>
          <span aria-hidden className="h-4 w-px shrink-0 bg-[var(--edge-strong)] max-sm:hidden" />
          <BookSwitcher />
        </div>

        <MobileDock isMobile={isMobile} />

        <div className="flex shrink-0 items-center gap-2 max-md:gap-1">
          <SyncStatusPill />
          <div className="flex items-center gap-1">
            <Tip label={prefs.hide_amounts ? "显示金额" : "隐藏金额"}>
              <Button variant="icon" size="icon-sm" className="h-8 w-8 rounded-[var(--radius-chip)] max-md:h-10 max-md:w-10" aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"} onClick={() => update({ hide_amounts: !prefs.hide_amounts })}>
                {prefs.hide_amounts ? <EyeOff size={16} /> : <Eye size={16} />}
              </Button>
            </Tip>
            <Tip label="切换明暗">
              <Button variant="icon" size="icon-sm" className="h-8 w-8 rounded-[var(--radius-chip)] max-md:h-10 max-md:w-10" aria-label="切换明暗" onClick={() => update({ color_mode: dark ? "light" : "dark" })}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </Button>
            </Tip>
            {onOpenCommand && (
              <Tip label="搜索与命令面板" shortcut="⌘K">
                <Button variant="icon" size="icon-sm" className="sky-desktop-only h-8 w-8 rounded-[var(--radius-chip)]" aria-label="搜索与命令面板" onClick={onOpenCommand}>
                  <Search size={16} />
                </Button>
              </Tip>
            )}
            <Tip label="设置与外观">
              <Link
                to="/settings"
                aria-label="设置与外观"
                className={cn(buttonVariants({ variant: "icon", size: "icon-sm" }), "sky-desktop-only h-8 w-8 rounded-[var(--radius-chip)] no-underline", pathname === "/settings" && "bg-[var(--slot)] text-[var(--ink)]")}
              >
                <Settings size={16} />
              </Link>
            </Tip>
          </div>
          <span aria-hidden className="sky-desktop-only mx-1 h-4 w-px shrink-0 bg-[var(--edge)]" />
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
