import { useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Command } from "cmdk"
import * as Dialog from "@radix-ui/react-dialog"
import {
  Eye,
  EyeOff,
  Home,
  LayoutGrid,
  LineChart,
  ListOrdered,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  PenLine,
  Sun,
  Target,
  Wallet,
} from "lucide-react"
import { formatMoney, useApiList, useApp } from "@/core"
import type { Account, Category } from "@/types/api"
import { EntityIcon } from "./EntityIcon"
import { hub, isAiTool, searchTarget, tools } from "@/tools/catalog"
import { toolOrigin } from "@/tools/context"

const NAV_ITEMS = [
  ["/", "首页", Home],
  ["/ledger", "明细", ListOrdered],
  ["/accounts", "账户", Wallet],
  ["/analytics", "统计", LineChart],
  ["/budgets", "预算", Target],
  ["/settings", "设置外观", Settings],
] as const

const SEARCH_ITEMS = [
  ["/settings?tab=home", "首页布局", LayoutGrid],
  ["/inventory", "物品药箱", Package],
] as const

export function CommandPalette({
  open,
  onOpenChange,
  onQuickAdd,
  dark,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onQuickAdd: (text?: string) => void
  dark: boolean
}) {
  const nav = useNavigate()
  const location = useLocation()
  const { prefs, update } = useApp()
  const [query, setQuery] = useState("")
  const accounts = useApiList<Account>(open ? "accounts" : "")
  const expenseCats = useApiList<Category>(open ? "categories?type=expense" : "")
  const incomeCats = useApiList<Category>(open ? "categories?type=income" : "")

  const go = (path: string) => {
    onOpenChange(false)
    setQuery("")
    nav(path, { state: path.startsWith("/tools/") ? toolOrigin(location) : undefined })
  }

  const quick = (text?: string) => {
    onOpenChange(false)
    setQuery("")
    onQuickAdd(text)
  }

  const aiEnabled = prefs.ai_enabled !== false
  const q = query.trim()
  const hasAmountHint = /\d/.test(q) && !/^s3$/i.test(q)
  const categories = q ? [...expenseCats, ...incomeCats] : []

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-50 bg-black/36" />
        <Dialog.Content
          aria-describedby={undefined}
          className="sky-cmd-anim fixed top-[20%] left-1/2 z-[60] w-[min(92vw,520px)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-modal)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-pop)] outline-none"
        >
          <Dialog.Title className="sr-only">命令面板</Dialog.Title>
          <Command label="命令面板" className="flex flex-col">
            <div className="flex items-center gap-2.5 border-b border-[var(--edge)] px-4">
              <Search size={16} className="text-[var(--muted)]" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder="搜索页面、账户、分类，或输入金额记账…"
                className="h-12 w-full bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
              />
              <kbd className="auth-kbd shrink-0">ESC</kbd>
            </div>
            <Command.List className="max-h-[340px] overflow-y-auto p-2">
              <Command.Empty className="py-6 text-center text-[13px] text-[var(--muted)]">
                没有匹配命令
              </Command.Empty>
              {hasAmountHint && (
                <Command.Group heading="极速记账">
                  <Command.Item
                    value={`quick ${q}`}
                    onSelect={() => quick(q)}
                    className="bg-[var(--accent-soft)]/55 ring-1 ring-[var(--accent)]/18"
                  >
                    <PenLine size={16} className="text-[var(--accent)]" />
                    <span>{aiEnabled ? `AI 识别记账：${q}` : `快速记账：${q}`}</span>
                  </Command.Item>
                </Command.Group>
              )}
              <Command.Group heading="常用操作">
                <Command.Item onSelect={() => quick()}>
                  <Plus size={16} className="text-[var(--accent)]" />
                  <span>记一笔</span>
                </Command.Item>
                <Command.Item
                  onSelect={() => {
                    update({ hide_amounts: !prefs.hide_amounts })
                    onOpenChange(false)
                  }}
                >
                  {prefs.hide_amounts ? <Eye size={16} /> : <EyeOff size={16} />}
                  <span>{prefs.hide_amounts ? "显示金额" : "隐藏金额"}</span>
                </Command.Item>
                <Command.Item
                  onSelect={() => {
                    update({ color_mode: dark ? "light" : "dark" })
                    onOpenChange(false)
                  }}
                >
                  {dark ? <Sun size={16} /> : <Moon size={16} />}
                  <span>切换{dark ? "浅色" : "深色"}外观</span>
                </Command.Item>
              </Command.Group>
              {accounts.length > 0 && (
                <Command.Group heading="账户">
                  {accounts.map((acc) => (
                    <Command.Item
                      key={`acc-${acc.id}`}
                      value={`账户 ${acc.name} ${acc.type}`}
                      onSelect={() => go(`/accounts?account_id=${acc.id}`)}
                    >
                      <EntityIcon name={acc.icon} size="sm" />
                      <span className="min-w-0 flex-1 truncate">{acc.name}</span>
                      <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                        {prefs.hide_amounts ? "****" : formatMoney(acc.balance_cents)}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {categories.length > 0 && (
                <Command.Group heading="分类明细">
                  {categories.map((cat) => (
                    <Command.Item
                      key={`cat-${cat.id}`}
                      value={`分类 ${cat.name} ${cat.type === "income" ? "收入" : "支出"}`}
                      onSelect={() => go(`/ledger?type=${cat.type}&category_id=${cat.id}`)}
                    >
                      <EntityIcon name={cat.icon} size="sm" />
                      <span className="min-w-0 flex-1 truncate">{cat.name}</span>
                      <span className="shrink-0 text-[12px] text-[var(--muted)]">
                        {cat.type === "income" ? "收入" : "支出"}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="跳转页面">
                {NAV_ITEMS.map(([path, label, Icon]) => (
                  <Command.Item key={path} onSelect={() => go(path)}>
                    <Icon size={16} className="text-[var(--muted)]" />
                    <span>{label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
              {q && (
                <Command.Group heading={hub.label}>
                  {SEARCH_ITEMS.map(([path, label, Icon]) => (
                    <Command.Item key={path} onSelect={() => go(path)}>
                      <Icon size={16} className="text-[var(--muted)]" />
                      <span>{label}</span>
                    </Command.Item>
                  ))}
                  <Command.Item onSelect={() => go(hub.path)} keywords={["工具", "全部功能"]}>
                    <LayoutGrid size={16} className="text-[var(--muted)]" />
                    <span>{hub.label}</span>
                  </Command.Item>
                  {tools.filter((item) => aiEnabled || !isAiTool(item.key)).map((item) => (
                    <Command.Item key={item.key} value={item.label} keywords={[item.key, item.group, item.hint, ...item.aliases.split(" ")]} onSelect={() => go(searchTarget(item, q))}>
                      <item.Icon size={16} className="text-[var(--muted)]" />
                      <span>{item.label}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
