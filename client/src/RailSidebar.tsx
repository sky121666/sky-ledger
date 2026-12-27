import { VerticalIndicator } from "./VerticalIndicator"
import { RailAccountTree } from "./RailAccountTree"
import { BookSwitcher } from "./BookSwitcher"
import { Link, useLocation } from "react-router-dom"
import {
  CalendarRange,
  Compass,
  Eye,
  EyeOff,
  LayoutDashboard,
  LineChart,
  Moon,
  Package,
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
import { NotificationBellButton } from "@/features/aiInbox"
import { LocalSyncPill } from "@/features/settings"
import { Button, ThinScrollArea, Tip } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import { isBookMember } from "@/platform/bookSession"
import { useUpdateStatus } from "@/platform/updateChecker"

const OVERVIEW_GROUP = {
  title: "账务总览",
  items: [
    { path: "/", label: "首页", Icon: LayoutDashboard },
    { path: "/ledger", label: "明细", Icon: ReceiptText },
    { path: "/accounts", label: "账户", Icon: Wallet },
    { path: "/analytics", label: "统计", Icon: LineChart },
    { path: "/budgets", label: "预算", Icon: Target },
  ],
} as const

const TOOLS_GROUP = {
  title: "资产与工具",
  items: [
    { path: "/inventory", label: "物品", Icon: Package },
    { path: "/liabilities", label: "分期借贷", Icon: CalendarRange },
    { path: "/tools", label: "功能中心", Icon: Compass },
  ],
} as const

const SYSTEM_GROUP = {
  title: "系统",
  items: [
    { path: "/settings", label: "设置外观", Icon: Settings },
  ],
} as const

function isRailLinkActive(path: string, pathname: string) {
  if (path === "/") return pathname === "/"
  return pathname === path || pathname.startsWith(`${path}/`)
}

export function RailSidebar({ dark, overlay, onOpenCommand }: { dark: boolean; overlay?: boolean; onOpenCommand?: () => void }) {
  const { prefs, update, quick } = useApp()
  const { pathname } = useLocation()
  const { hasVisibleUpdate } = useUpdateStatus()
  const member = isBookMember()
  const groups = member ? [OVERVIEW_GROUP, SYSTEM_GROUP] : [OVERVIEW_GROUP, TOOLS_GROUP, SYSTEM_GROUP]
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
          <>
            <Tip label="快速记一笔" shortcut="N" side="right">
              <button
                type="button"
                aria-label="记一笔"
                onClick={() => quick()}
                className="mx-auto flex h-9 w-10 cursor-pointer items-center justify-center rounded-[var(--radius-slot)] border border-[var(--edge-strong)] bg-[var(--card)] text-[var(--accent-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors hover:border-[var(--accent)]/45 hover:bg-[var(--accent-soft)]"
              >
                <Plus size={17} strokeWidth={2} />
              </button>
            </Tip>
            {onOpenCommand && (
              <Tip label="搜索与命令面板" shortcut="⌘K" side="right">
                <Button variant="icon" size="icon-sm" aria-label="搜索与命令面板" onClick={onOpenCommand} className="mx-auto h-9 w-10 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)]">
                  <Search size={16} />
                </Button>
              </Tip>
            )}
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => quick()}
              className="group flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-between rounded-[var(--radius-slot)] border border-[var(--edge-strong)] bg-[var(--card)] px-2.5 text-[13px] font-medium text-[var(--ink)] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-colors hover:border-[var(--accent)]/45 hover:bg-[var(--accent-soft)]/70"
            >
              <span className="inline-flex items-center gap-2 truncate">
                <Plus size={15} strokeWidth={2} className="shrink-0 text-[var(--accent-ink)] transition-transform duration-150 group-hover:scale-110" />
                <span className="truncate">记一笔</span>
              </span>
              <kbd className="auth-kbd shrink-0">N</kbd>
            </button>
            {onOpenCommand && (
              <Tip label="搜索与命令面板" shortcut="⌘K" side="bottom">
                <button
                  type="button"
                  onClick={onOpenCommand}
                  aria-label="搜索与命令面板"
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] text-[var(--muted)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-[var(--edge-strong)] hover:text-[var(--ink)]"
                >
                  <Search size={15} />
                </button>
              </Tip>
            )}
          </div>
        )}
      </div>

      <ThinScrollArea className="mt-3 min-h-0 flex-1 pb-3">
        <nav aria-label="主导航" className="relative mb-3 flex shrink-0 flex-col gap-3 [&>span]:rounded-[var(--radius-chip)] [&>span]:border-[var(--accent)]/30 [&>span]:bg-[var(--accent-soft)]">
          <VerticalIndicator selection={pathname} collapsed={collapsed} />
          {groups.map((group) => (
            <div key={group.title} className="flex flex-col gap-0.5">
              {!collapsed && (
                <div className="px-3 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--muted)]">
                  {group.title}
                </div>
              )}
              {group.items.map(({ path, label, Icon }) => {
                const isActive = isRailLinkActive(path, pathname)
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
                    <Icon size={16} className={cn("relative z-[1]", !isActive && "text-[var(--muted)]")} />
                    {!collapsed && <span className="relative z-[1] truncate">{label}</span>}
                    {path === "/settings" && hasVisibleUpdate && (
                      <span aria-label="有新版本" className={cn("size-1.5 rounded-full bg-[var(--accent)]", collapsed ? "absolute top-2 right-2" : "relative z-[1] ml-auto shrink-0")} />
                    )}
                  </Link>
                )
                return collapsed ? <Tip key={path} label={label} side="right">{link}</Tip> : link
              })}
            </div>
          ))}
        </nav>
        {!collapsed && <RailAccountTree />}
      </ThinScrollArea>

      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--edge)] pt-2">
        <div className={cn("flex gap-1.5 empty:hidden", collapsed ? "flex-col items-center" : "flex-wrap justify-start")}>
          <LocalSyncPill compact={collapsed} />
          <SyncStatusPill compact={collapsed} />
        </div>
        <div className={cn("flex items-center", collapsed ? "flex-col gap-1" : "justify-between")}>
          {!collapsed && <span className="pl-1 text-[11.5px] text-[var(--muted)]">快捷显示</span>}
          <div className={cn("flex items-center gap-0.5 rounded-[var(--radius-slot)] bg-[var(--slot)]/65 p-0.5", collapsed && "flex-col")}>
            <NotificationBellButton side={collapsed ? "right" : "top"} />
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

export { VerticalIndicator }
