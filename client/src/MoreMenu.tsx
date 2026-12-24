import { useState } from "react"
import { Link, useLocation } from "react-router-dom"
import { CalendarRange, ChevronRight, Compass, HandCoins, LayoutGrid, Moon, Package, Settings, Sun, Target } from "lucide-react"
import { InspectorDrawer } from "@/components/blocks"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SegmentedControl } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"

const budget = { path: "/budgets", label: "预算", Icon: Target, hint: "月度与分类限额" }
const inventory = { path: "/inventory", label: "物品药箱", Icon: Package, hint: "库存与临期提醒" }
const installments = { path: "/tools/installments", label: "分期计划", Icon: CalendarRange, hint: "期数与还款进度" }
const lendings = { path: "/tools/lendings", label: "往来借条", Icon: HandCoins, hint: "借出借入与收还款" }
const tools = { path: "/tools", label: "功能中心", Icon: Compass, hint: "专项分析、储蓄、订阅与全部工具" }
const settings = { path: "/settings", label: "设置外观", Icon: Settings }
const cards = [budget, inventory, installments, lendings]
const desktopLinks = [inventory, installments, lendings, budget, tools, settings]

export function MoreMenu({ isMobile, dark }: { isMobile: boolean; dark?: boolean }) {
  const { pathname } = useLocation()
  const { prefs, update } = useApp()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const matches = ({ path }: { path: string }) => pathname === path || pathname.startsWith(path + "/")
  const active = (isMobile ? desktopLinks : [inventory, tools]).some(matches)
  const ModeIcon = dark ? Moon : Sun
  const trigger = (
    <Button variant="icon" size="icon-sm" aria-label="更多"
      {...(isMobile && { "aria-haspopup": "dialog", "aria-expanded": open, onClick: () => setOpen(true) })}
      className={cn("h-8 w-8 rounded-[var(--radius-chip)] max-md:h-10 max-md:w-10",
        active && "bg-[var(--accent-soft)] text-[var(--accent-ink)]")}>
      <LayoutGrid size={isMobile ? 18 : 16} strokeWidth={1.75} />
    </Button>
  )

  if (!isMobile) return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {desktopLinks.map(({ path, label, Icon }) => (
          <DropdownMenuItem key={path} asChild>
            <Link to={path} className={cn("no-underline", matches({ path }) && "bg-[var(--slot)] text-[var(--accent-ink)]")}>
              <Icon size={15} strokeWidth={1.75} />{label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <>
      {trigger}
      <InspectorDrawer title="更多" open={open} onClose={close}>
        <h3 className="mb-2 text-xs font-medium text-[var(--muted)]">专项账务</h3>
        <div className="grid grid-cols-2 gap-2.5">
          {cards.map(({ path, label, Icon, hint }) => (
            <Link key={path} to={path} onClick={close}
              className="flex flex-col items-start rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 text-[var(--ink)] no-underline transition-colors active:bg-[var(--slot-hover)]">
              <span className="mb-2 grid size-8 place-items-center rounded-[var(--radius-chip)] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                <Icon size={17} strokeWidth={1.75} />
              </span>
              <span className="text-sm font-semibold">{label}</span>
              <span className="mt-0.5 text-xs text-[var(--muted)]">{hint}</span>
            </Link>
          ))}
        </div>
        <Link to={tools.path} onClick={close}
          className="mt-2.5 flex items-center gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 text-[var(--ink)] no-underline active:bg-[var(--slot-hover)]">
          <span className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-chip)] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
            <tools.Icon size={17} strokeWidth={1.75} />
          </span>
          <span>
            <span className="block text-sm font-semibold">{tools.label}</span>
            <span className="mt-0.5 block text-xs text-[var(--muted)]">{tools.hint}</span>
          </span>
          <ChevronRight className="ml-auto shrink-0 text-[var(--muted)]" size={16} strokeWidth={1.75} />
        </Link>
        <h3 className="mt-5 mb-2 text-xs font-medium text-[var(--muted)]">外观与设置</h3>
        <div className="rounded-[var(--radius-slot)] bg-[var(--slot)] text-sm font-medium">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span className="flex items-center gap-2"><ModeIcon size={16} strokeWidth={1.75} />明暗模式</span>
            <SegmentedControl value={prefs.color_mode} items={{ light: "浅色", dark: "深色", system: "系统" }}
              onChange={color_mode => update({ color_mode })} className="[&>button]:px-2.5" />
          </div>
          <Link to={settings.path} onClick={close}
            className="flex items-center gap-2 rounded-b-[var(--radius-slot)] border-t border-[var(--edge)] p-3 text-[var(--ink)] no-underline active:bg-[var(--slot-hover)]">
            <Settings size={16} strokeWidth={1.75} />{settings.label}
            <ChevronRight className="ml-auto text-[var(--muted)]" size={16} strokeWidth={1.75} />
          </Link>
        </div>
      </InspectorDrawer>
    </>
  )
}
