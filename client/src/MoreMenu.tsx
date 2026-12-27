import { useState, type CSSProperties } from "react"
import { Link, useLocation } from "react-router-dom"
import { CalendarRange, ChevronRight, Compass, FileChartPie, LayoutGrid, Moon, Package, Settings, Sun, Target } from "lucide-react"
import type { CategoryTone } from "@/components/bento"
import { InspectorDrawer } from "@/components/blocks"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SegmentedControl } from "@/components/ui"
import { useApp } from "@/core"
import { hapticTap } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { isBookMember } from "@/platform/bookSession"
import { useUpdateStatus } from "@/platform/updateChecker"

const budget = { path: "/budgets", label: "预算", Icon: Target, tone: "emerald" as CategoryTone }
const inventory = { path: "/inventory", label: "物品药箱", Icon: Package, tone: "amber" as CategoryTone }
const liabilities = { path: "/liabilities", label: "分期借贷", Icon: CalendarRange, tone: "rose" as CategoryTone }
const report = { path: "/tools/report", label: "月度报告", Icon: FileChartPie, tone: "blue" as CategoryTone }
const tools = { path: "/tools", label: "功能中心", Icon: Compass }
const settings = { path: "/settings", label: "设置外观", Icon: Settings }
const gridItems = [budget, inventory, liabilities, report]
const desktopSpecials = [inventory, liabilities, report]
const desktopOthers = [tools]
const modeLabels = { light: "浅色", dark: "深色", system: "跟随系统" } as const

export function MoreMenu({ isMobile, dark }: { isMobile: boolean; dark?: boolean }) {
  const { pathname } = useLocation()
  const { prefs, update } = useApp()
  const { hasVisibleUpdate } = useUpdateStatus()
  const [open, setOpen] = useState(false)
  const member = isBookMember()
  const close = () => setOpen(false)
  const tapLink = () => { hapticTap("light"); close() }
  const matches = ({ path }: { path: string }) => pathname === path || pathname.startsWith(path + "/")
  const visibleGridItems = member ? [budget] : gridItems
  const visibleDesktopSpecials = member ? [] : desktopSpecials
  const visibleDesktopOthers = member ? [] : desktopOthers
  const active = (isMobile
    ? [...visibleGridItems, ...(member ? [] : [tools]), settings]
    : [...visibleDesktopSpecials, ...visibleDesktopOthers]
  ).some(matches)
  const ModeIcon = dark ? Moon : Sun
  if (!isMobile && !visibleDesktopSpecials.length && !visibleDesktopOthers.length) return null
  const trigger = (
    <Button variant="icon" size="icon-sm" aria-label="更多"
      {...(isMobile && { "aria-haspopup": "dialog", "aria-expanded": open, onClick: () => { hapticTap("light"); setOpen(true) } })}
      className={cn("relative h-8 w-8 rounded-[var(--radius-chip)] max-md:h-10 max-md:w-10",
        active && "bg-[var(--accent-soft)] text-[var(--accent-ink)]")}>
      <LayoutGrid size={isMobile ? 18 : 16} strokeWidth={1.75} />
      {isMobile && hasVisibleUpdate && <span aria-label="有新版本" className="absolute top-2 right-2 size-1.5 rounded-full bg-[var(--accent)]" />}
    </Button>
  )

  if (!isMobile) return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {visibleDesktopSpecials.map(({ path, label, Icon }) => (
          <DropdownMenuItem key={path} asChild>
            <Link to={path} className={cn("no-underline", matches({ path }) && "bg-[var(--slot)] text-[var(--accent-ink)]")}>
              <Icon size={15} strokeWidth={1.75} />{label}
            </Link>
          </DropdownMenuItem>
        ))}
        <div role="separator" className="my-1 h-px bg-[var(--edge)]" />
        {visibleDesktopOthers.map(({ path, label, Icon }) => (
          <DropdownMenuItem key={path} asChild>
            <Link to={path} className={cn("no-underline", matches({ path }) && "bg-[var(--slot)] text-[var(--accent-ink)]")}>
              <Icon size={15} strokeWidth={1.75} />{label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const rowCls = "flex min-h-[50px] items-center gap-3 px-3.5 py-2.5 text-[14px] font-medium text-[var(--ink)] no-underline transition-colors active:bg-[var(--slot-hover)]"

  return (
    <>
      {trigger}
      <InspectorDrawer title="更多" open={open} onClose={close}>
        <div className="grid grid-cols-4 gap-1 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-2 shadow-[var(--shadow-card)]">
          {visibleGridItems.map(({ path, label, Icon, tone }) => {
            const current = matches({ path })
            return (
              <Link key={path} to={path} onClick={tapLink}
                className={cn("flex flex-col items-center rounded-[var(--radius-slot)] px-1 py-2.5 text-center no-underline outline-none transition-[background-color,scale] duration-150 active:bg-[var(--slot)] motion-safe:active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-[var(--accent)]", current && "bg-[var(--slot)]/70")}>
                <span style={{ "--icon-tint": `var(--tone-${tone})`, "--icon-bg": `var(--tone-${tone}-bg)` } as CSSProperties}
                  className="entity-icon grid size-11 place-items-center rounded-[13px] transition-colors">
                  <Icon size={20} strokeWidth={1.75} />
                </span>
                <span className={cn("mt-1.5 w-full truncate text-[12px] font-medium leading-tight",
                  current ? "text-[var(--accent-ink)]" : "text-[var(--ink)]")}>
                  {label}
                </span>
              </Link>
            )
          })}
        </div>

        <div className="mt-3 divide-y divide-[var(--edge)]/70 overflow-hidden rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-card)]">
          {!member && (
            <Link to={tools.path} onClick={tapLink} className={rowCls}>
              <Compass size={18} strokeWidth={1.75} className="shrink-0 text-[var(--ink-secondary)]" />
              <span>{tools.label}</span>
              <span className="ml-auto flex shrink-0 items-center gap-1 text-[12.5px] font-normal text-[var(--muted)]">
                全部工具
                <ChevronRight size={15} strokeWidth={1.75} />
              </span>
            </Link>
          )}
          <Link to={settings.path} onClick={tapLink} className={rowCls}>
            <Settings size={18} strokeWidth={1.75} className="shrink-0 text-[var(--ink-secondary)]" />
            <span>{settings.label}</span>
            {hasVisibleUpdate && <span aria-label="有新版本" className="size-1.5 rounded-full bg-[var(--accent)]" />}
            <span aria-hidden className="ml-auto flex shrink-0 items-center gap-1 text-[12.5px] font-normal text-[var(--muted)]">
              {modeLabels[prefs.color_mode]}
              <ChevronRight size={15} strokeWidth={1.75} />
            </span>
          </Link>
          <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[14px] font-medium text-[var(--ink)]">
            <span className="flex items-center gap-3">
              <ModeIcon size={18} strokeWidth={1.75} className="shrink-0 text-[var(--ink-secondary)]" />
              明暗模式
            </span>
            <SegmentedControl value={prefs.color_mode} items={{ light: "浅色", dark: "深色", system: "系统" }}
              onChange={color_mode => update({ color_mode })} className="[&>button]:px-2.5" />
          </div>
        </div>
      </InspectorDrawer>
    </>
  )
}
