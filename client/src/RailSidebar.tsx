import { motion } from "motion/react"
import { useLayoutEffect, useRef } from "react"
import { RailAccountTree } from "./RailAccountTree"
import { BookSwitcher } from "./BookSwitcher"
import { Link, useLocation } from "react-router-dom"
import {
  Eye,
  EyeOff,
  LayoutDashboard,
  LineChart,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Sun,
  Target,
  Wallet,
} from "lucide-react"
import { BrandMark, SyncStatusPill } from "@/components/bento"
import { Button, Tip } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"

const RAIL_GROUPS = [
  {
    title: "账务总览",
    items: [
      { path: "/", label: "首页", Icon: LayoutDashboard },
      { path: "/ledger", label: "明细", Icon: ReceiptText },
      { path: "/accounts", label: "账户", Icon: Wallet },
      { path: "/analytics", label: "统计", Icon: LineChart },
      { path: "/budgets", label: "预算", Icon: Target },
    ],
  },
  {
    title: "系统",
    items: [
      { path: "/settings", label: "设置外观", Icon: Settings },
    ],
  },
] as const

export function RailSidebar({ dark, overlay, onOpenCommand }: { dark: boolean; overlay?: boolean; onOpenCommand?: () => void }) {
  const { prefs, update, quick } = useApp()
  const { pathname } = useLocation()
  const collapsed = Boolean(prefs.rail_collapsed)
  const toggleLabel = collapsed ? "展开侧栏" : "收起侧栏"

  return (
    <aside aria-label="侧栏导航" className="sky-rail" data-overlay={overlay || undefined}>
      <div className={cn("flex items-center gap-2", collapsed ? "flex-col gap-2.5 px-0" : "justify-between pl-2.5 pr-1")}>
        <Link to="/" aria-label={prefs.brand_title} className="inline-flex min-w-0 items-center text-[var(--ink)] no-underline">
          <BrandMark collapsed={collapsed} />
        </Link>
        <Tip label={toggleLabel} side={collapsed ? "right" : "bottom"}>
          <Button
            variant="icon"
            size="icon-sm"
            aria-label={toggleLabel}
            onClick={() => update({ rail_collapsed: !collapsed })}
            className="h-8 w-8 shrink-0 rounded-[var(--radius-slot)] text-[var(--muted)] hover:text-[var(--ink)]"
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </Button>
        </Tip>
      </div>

      <div className="mt-3 flex flex-col gap-1.5">
        <BookSwitcher rail collapsed={collapsed} />
        {collapsed ? (
          <Tip label="快速记一笔" shortcut="N" side="right">
            <Button variant="primary" size="icon" aria-label="记一笔" onClick={() => quick()} className="mx-auto h-10 w-10 rounded-[var(--radius-slot)]">
              <Plus size={18} />
            </Button>
          </Tip>
        ) : (
          <Button variant="primary" size="md" onClick={() => quick()} className="w-full justify-between rounded-[var(--radius-slot)] px-3 text-[13px]">
            <span className="inline-flex items-center gap-2">
              <Plus size={16} />
              <span>记一笔</span>
            </span>
            <kbd className="rounded-[5px] border border-white/20 bg-white/15 px-1.5 py-0.5 text-[10.5px] font-medium leading-none">N</kbd>
          </Button>
        )}

        {onOpenCommand && (collapsed ? (
          <Tip label="搜索与命令面板" shortcut="⌘K" side="right">
            <Button variant="icon" size="icon-sm" aria-label="搜索与命令面板" onClick={onOpenCommand} className="mx-auto h-9 w-10 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)]">
              <Search size={16} />
            </Button>
          </Tip>
        ) : (
          <button
            type="button"
            onClick={onOpenCommand}
            aria-label="搜索与命令面板"
            className="flex h-9 w-full cursor-pointer items-center justify-between rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] px-3 hover:border-[var(--edge-strong)] text-[12.5px] text-[var(--muted)] transition-colors hover:text-[var(--ink)]"
          >
            <span className="inline-flex items-center gap-2">
              <Search size={14} />
              <span>搜索或跳转…</span>
            </span>
            <kbd className="auth-kbd">⌘K</kbd>
          </button>
        ))}
      </div>

      <div className="scroll-none mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-3">
        <nav aria-label="主导航" className="relative flex shrink-0 flex-col gap-3">
          {RAIL_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-0.5">
              {!collapsed && (
                <div className="px-3 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--muted)]">
                  {group.title}
                </div>
              )}
              {group.items.map(({ path, label, Icon }) => {
                const isActive = path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`)
                const link = (
                  <Link
                    key={path}
                    to={path}
                    aria-current={isActive ? "page" : undefined}
                    aria-label={collapsed ? label : undefined}
                    className={cn(
                      "relative z-[1] flex h-9 items-center rounded-[var(--radius-chip)] text-[13px] font-medium no-underline transition-colors",
                      collapsed ? "mx-auto w-10 justify-center px-0" : "w-full gap-2.5 px-3",
                      isActive
                        ? "text-[var(--accent-ink)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--slot)]/80 hover:text-[var(--ink)]",
                    )}
                  >
                    {isActive && (
                      <motion.span
                        aria-hidden layoutId="rail-nav-pill"
                        transition={collapsed ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40, mass: 0.7 }}
                        className="pointer-events-none absolute inset-0 rounded-[var(--radius-chip)] border border-[var(--accent)]/30 bg-[var(--accent-soft)] shadow-[var(--shadow-card)]"
                      />
                    )}
                    <Icon size={16} className={cn("relative z-[1]", !isActive && "text-[var(--muted)]")} />
                    {!collapsed && <span className="relative z-[1] truncate">{label}</span>}
                  </Link>
                )
                return collapsed ? <Tip key={path} label={label} side="right">{link}</Tip> : link
              })}
            </div>
          ))}
        </nav>
        {!collapsed && <RailAccountTree />}
      </div>

      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--edge)] pt-2">
        <div className={cn("flex empty:hidden", collapsed ? "justify-center" : "justify-start")}>
          <SyncStatusPill compact={collapsed} />
        </div>
        <div className={cn("flex items-center", collapsed ? "flex-col gap-1" : "justify-between")}>
          {!collapsed && <span className="pl-1 text-[11.5px] text-[var(--muted)]">快捷显示</span>}
          <div className={cn("flex items-center gap-0.5 rounded-[var(--radius-slot)] bg-[var(--slot)]/65 p-0.5", collapsed && "flex-col")}>
            <Tip label={prefs.hide_amounts ? "显示金额" : "隐藏金额"} side={collapsed ? "right" : "top"}>
              <Button variant="icon" size="icon-sm" className="h-8 w-8 rounded-[var(--radius-chip)]" aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"} onClick={() => update({ hide_amounts: !prefs.hide_amounts })}>
                {prefs.hide_amounts ? <EyeOff size={16} /> : <Eye size={16} />}
              </Button>
            </Tip>
            <Tip label="切换明暗" side={collapsed ? "right" : "top"}>
              <Button variant="icon" size="icon-sm" className="h-8 w-8 rounded-[var(--radius-chip)]" aria-label="切换明暗" onClick={() => update({ color_mode: dark ? "light" : "dark" })}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </Button>
            </Tip>
          </div>
        </div>
      </div>
    </aside>
  )
}

export function VerticalIndicator({ selection, collapsed = false }: { selection: string; collapsed?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const placed = useRef(false)
  useLayoutEffect(() => {
    const marker = ref.current
    const container = marker?.parentElement
    if (!marker || !container) return
    const active = container.querySelector<HTMLElement>('[aria-current="page"]')
    if (!active) {
      placed.current = false
      marker.style.opacity = "0"
      return
    }
    const measure = () => {
      const row = active.getBoundingClientRect()
      const top = row.top - container.getBoundingClientRect().top + container.scrollTop
      const firstPlacement = !placed.current && row.height > 0
      if (firstPlacement) marker.style.transition = "none"
      marker.style.transform = `translateY(${top}px)`
      marker.style.height = `${row.height}px`
      marker.style.opacity = row.height ? "1" : "0"
      if (firstPlacement) {
        void marker.offsetHeight
        marker.style.transition = ""
        placed.current = true
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    observer.observe(active)
    return () => observer.disconnect()
  }, [selection, collapsed])
  return <span aria-hidden ref={ref} className={cn(
    "pointer-events-none absolute inset-x-0 top-0 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] opacity-0 shadow-[var(--shadow-card)] motion-safe:transition-[transform,height,opacity] motion-safe:duration-200",
    collapsed && "mx-auto w-10",
  )} />
}
