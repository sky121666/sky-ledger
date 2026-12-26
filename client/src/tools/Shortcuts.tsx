import { Link, useInRouterContext, useLocation } from "react-router-dom"
import { ArrowUpRight, Ellipsis, LayoutGrid } from "lucide-react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, buttonVariants } from "@/components/ui"
import { useApp } from "@/core"
import type { Account } from "@/types/api"
import { hub, isAiTool, selectTools, tools, type ToolEntry, type ToolKey } from "./catalog"
import { accountTools, toolOrigin } from "./context"

export function HubShortcut() {
  if (!tools.length) return null
  return (
    <Link aria-label={hub.label} title={hub.label} to={hub.path}
      className={buttonVariants({ variant: "soft", size: "sm", className: "no-underline max-md:size-10 max-md:p-0" })}>
      <LayoutGrid aria-hidden size={15} /><span className="max-md:hidden">{hub.label}</span>
    </Link>
  )
}

function toolLinks(items: readonly ToolKey[], month?: string) {
  return selectTools(items).map((tool) => {
    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && tool.key === "report") {
      return { ...tool, path: `${tool.path}?month=${month}` }
    }
    return tool
  })
}

function useVisibleToolLinks(items: readonly ToolKey[], month?: string) {
  const aiEnabled = useApp().prefs.ai_enabled !== false
  return toolLinks(items, month).filter((tool) => aiEnabled || !isAiTool(tool.key))
}

export function RelatedTools({ title, items, month, annual }: {
  title: string
  items: readonly ToolKey[]
  month: string
  annual?: boolean
}) {
  const origin = toolOrigin(useLocation())
  const links = useVisibleToolLinks(items, month)
  if (!links.length) return null
  return (
    <nav aria-label={title} className="mt-5 flex flex-wrap items-center gap-x-5 border-t border-[var(--edge)] pt-3 text-[13px] text-[var(--muted)]">
      <span className="font-medium max-md:w-full">{title}</span>
      {links.map(({ key, label, path }) => (
        <Link key={key} to={annual ? `${path}&period=year` : path} state={origin}
          className="inline-flex min-h-9 items-center gap-1 hover:text-[var(--ink)] max-md:min-h-11">
          {label}<ArrowUpRight aria-hidden size={14} strokeWidth={1.75} />
        </Link>
      ))}
    </nav>
  )
}

export function ToolShortcuts({ items, month }: { items: readonly ToolKey[]; month?: string }) {
  const links = useVisibleToolLinks(items, month)
  const routed = useInRouterContext()
  return routed && links.length ? <ShortcutRow links={links} /> : null
}

export function ToolOverflowMenu({ items, month, label = "更多功能" }: {
  items: readonly ToolKey[]
  month?: string
  label?: string
}) {
  const routed = useInRouterContext()
  const links = useVisibleToolLinks(items, month)
  if (!routed || !links.length) return null
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="soft" size="sm" aria-label={label} title={label} className="h-9 w-9 rounded-[var(--radius-slot)] p-0 max-md:size-10">
          <Ellipsis size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ToolMenuItems links={links} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AccountShortcuts({ account }: { account: Account }) {
  const links = accountTools(account)
  return links.length ? <ShortcutRow links={links} account={account.id} /> : null
}

function ShortcutRow({ links, account }: { links: ToolEntry[]; account?: number }) {
  const { pathname, search } = useLocation()
  const origin = toolOrigin({ pathname, search: account ? `?account_id=${account}` : search })
  return (
    <nav aria-label="相关功能" className="flex min-w-0 flex-wrap items-center gap-2 max-md:order-last">
      {links.map(({ Icon, key, label, path }) => (
        <Link key={key} to={path} state={origin}
          className={buttonVariants({ variant: "soft", size: "sm", className: "no-underline max-md:h-11" })}>
          <Icon aria-hidden size={15} />{label}
        </Link>
      ))}
    </nav>
  )
}

export type MenuToolLink = { path: string; Icon: ToolEntry["Icon"]; label: string }

function ToolMenuItems({ links }: { links: MenuToolLink[] }) {
  const origin = toolOrigin(useLocation())
  return links.map(({ path, Icon, label }) => (
    <DropdownMenuItem key={path} asChild className="max-md:min-h-11">
      <Link to={path} state={origin} className="no-underline">
        <Icon size={15} aria-hidden className="opacity-75" />{label}
      </Link>
    </DropdownMenuItem>
  ))
}

export function LedgerMenuItems() {
  const links = selectTools(["templates", "recurring", "bank", "history", "rules"])
  if (!links.length) return null
  return (
    <>
      <div role="separator" className="my-1 border-t border-[var(--edge)]" />
      <ToolMenuItems links={links} />
    </>
  )
}

export function TransactionMenu({ id, links }: { id: number; links: MenuToolLink[] }) {
  if (!links.length) return null
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="icon" size="icon-sm" aria-label={`交易操作 编号 ${id}`} title="交易操作"
          className="max-md:size-11" onClick={(event) => event.stopPropagation()}>
          <Ellipsis size={17} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}>
        <ToolMenuItems links={links} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
