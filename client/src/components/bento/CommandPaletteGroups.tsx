import { Command } from "cmdk"
import { Home, LayoutGrid, LineChart, ListOrdered, Package, Settings, Target, Wallet } from "lucide-react"
import { formatMoney } from "@/core"
import type { Account, Category } from "@/types/api"
import { EntityIcon } from "./EntityIcon"
import { hub, isAiTool, searchTarget, tools } from "@/tools/catalog"

const NAV_ITEMS = [
  ["/", "首页", Home],
  ["/ledger", "明细", ListOrdered],
  ["/accounts", "账户", Wallet],
  ["/analytics", "统计", LineChart],
  ["/budgets", "预算", Target],
  ["/settings", "设置外观", Settings],
] as const

const SEARCH_ITEMS = [
  ["/settings?section=layout", "首页布局", LayoutGrid],
  ["/inventory", "物品药箱", Package],
] as const

export function CommandPaletteGroups({
  accounts,
  categories,
  hideAmounts,
  aiEnabled,
  query,
  onNavigate,
}: {
  accounts: Account[]
  categories: Category[]
  hideAmounts: boolean
  aiEnabled: boolean
  query: string
  onNavigate: (path: string) => void
}) {
  return (
    <>
      {accounts.length > 0 && (
        <Command.Group heading="账户">
          {accounts.map((acc) => (
            <Command.Item
              key={`acc-${acc.id}`}
              value={`账户 ${acc.name} ${acc.type}`}
              onSelect={() => onNavigate(`/accounts?account_id=${acc.id}`)}
            >
              <EntityIcon name={acc.icon} size="sm" />
              <span className="min-w-0 flex-1 truncate">{acc.name}</span>
              <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                {hideAmounts ? "****" : formatMoney(acc.balance_cents)}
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
              onSelect={() => onNavigate(`/ledger?type=${cat.type}&category_id=${cat.id}`)}
            >
              <EntityIcon name={cat.icon} color={cat.color} size="sm" />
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
          <Command.Item key={path} onSelect={() => onNavigate(path)}>
            <Icon size={16} className="text-[var(--muted)]" />
            <span>{label}</span>
          </Command.Item>
        ))}
      </Command.Group>
      {query && (
        <Command.Group heading={hub.label}>
          {SEARCH_ITEMS.map(([path, label, Icon]) => (
            <Command.Item key={path} onSelect={() => onNavigate(path)}>
              <Icon size={16} className="text-[var(--muted)]" />
              <span>{label}</span>
            </Command.Item>
          ))}
          <Command.Item onSelect={() => onNavigate(hub.path)} keywords={["工具", "全部功能"]}>
            <LayoutGrid size={16} className="text-[var(--muted)]" />
            <span>{hub.label}</span>
          </Command.Item>
          {tools.filter((item) => aiEnabled || !isAiTool(item.key)).map((item) => (
            <Command.Item
              key={item.key}
              value={item.label}
              keywords={[item.key, item.group, item.hint, ...item.aliases.split(" ")]}
              onSelect={() => onNavigate(searchTarget(item, query))}
            >
              <item.Icon size={16} className="text-[var(--muted)]" />
              <span>{item.label}</span>
            </Command.Item>
          ))}
        </Command.Group>
      )}
    </>
  )
}
