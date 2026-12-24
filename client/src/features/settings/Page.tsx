import { VerticalIndicator } from "@/RailSidebar"
import { useSearchParams } from "react-router-dom"
import { Bell, BookOpen, Database, LayoutGrid, ListFilter, Palette, Puzzle, ShieldCheck, Sparkles, Tags, Webhook } from "lucide-react"
import { BentoCard, PageTopBar, ScrollFadeRow } from "@/components/bento"
import { cn } from "@/lib/utils"
import { WidgetLayoutList } from "@/features/widgetLayout"
import { AccountSecurityCard } from "./AccountSecurityCard"
import { AiProviderCard } from "./AiProviderCard"
import { AppearanceBentoCard } from "./AppearanceBentoCard"
import { CatalogIconManager } from "./CatalogIconManager"
import { DuplicateIgnoreRulesCard } from "./DuplicateIgnoreRulesCard"
import { DataBackupCard } from "./DataBackupCard"
import { EmbeddedSettingTool, ExtensionsPanel } from "./ExtensionsTab"
import { NotificationCenterCard } from "./NotificationCenterCard"
import { WebhookTokenCard } from "./WebhookTokenCard"

export { AiProviderCard }

type SettingsTab = "appearance" | "home" | "catalog" | "rules" | "ai" | "notifications" | "webhooks" | "books" | "data" | "account" | "extensions"

const NAV_GROUPS: Array<{
  title: string
  items: Array<{ id: SettingsTab; label: string; Icon: typeof Palette }>
}> = [
  {
    title: "体验与外观",
    items: [
      { id: "appearance", label: "外观与显示", Icon: Palette },
      { id: "home", label: "首页布局", Icon: LayoutGrid },
    ],
  },
  {
    title: "记账与规则",
    items: [
      { id: "catalog", label: "分类与标签", Icon: Tags },
      { id: "rules", label: "自动规则", Icon: ListFilter },
      { id: "ai", label: "AI 快记", Icon: Sparkles },
      { id: "notifications", label: "消息通知", Icon: Bell },
      { id: "webhooks", label: "快捷 Webhook", Icon: Webhook },
    ],
  },
  {
    title: "账本与安全",
    items: [
      { id: "books", label: "账本与成员", Icon: BookOpen },
      { id: "data", label: "数据与备份", Icon: Database },
      { id: "account", label: "账号与安全", Icon: ShieldCheck },
    ],
  },
  { title: "扩展与实验", items: [{ id: "extensions", label: "扩展模块", Icon: Puzzle }] },
]

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items)

function revealSelectedTab(button: HTMLButtonElement | null) {
  const row = button?.closest<HTMLElement>("[data-settings-tabs]")
  if (!button || !row) return
  const viewport = row.getBoundingClientRect()
  if (!viewport.width) return
  const item = button.getBoundingClientRect()
  // 仅横向移动分组栏，避开 ScrollFadeRow 两端的淡出区域。
  const inset = Math.min(18, Math.max(0, (viewport.width - item.width) / 2))
  if (item.left < viewport.left) row.scrollLeft += item.left - viewport.left - inset
  else if (item.right > viewport.right) row.scrollLeft += item.right - viewport.right + inset
}

export function Settings() {
  const [params, setParams] = useSearchParams()
  const tab = ALL_ITEMS.find(({ id }) => id === params.get("tab"))?.id ?? "appearance"
  const setTab = (next: SettingsTab) => {
    const search = new URLSearchParams(params)
    if (next === "appearance") search.delete("tab")
    else search.set("tab", next)
    setParams(search, { replace: true })
  }
  return (
    <>
      <PageTopBar title="设置" />

      <div className="mb-4 md:hidden">
        <ScrollFadeRow data-settings-tabs>
          <div role="tablist" aria-label="设置分组" className="inline-flex items-center gap-1.5 pb-1">
            {ALL_ITEMS.map(({ id, label, Icon }) => {
              const active = tab === id
              return (
                <button
                  key={id}
                  ref={active ? revealSelectedTab : undefined}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={cn(
                    "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors motion-safe:active:scale-[0.97]",
                    active
                      ? "border border-[var(--accent)]/35 bg-[var(--accent-soft)] font-semibold text-[var(--accent-ink)]"
                      : "border border-transparent bg-[var(--slot)]/75 text-[var(--muted)] active:bg-[var(--slot)]",
                  )}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
        </ScrollFadeRow>
      </div>

      <div className="flex items-start gap-6 max-md:block">
        <aside
          aria-label="设置导航"
          className="sticky top-[84px] flex w-[212px] shrink-0 flex-col gap-5 max-md:hidden"
        >
          <VerticalIndicator selection={tab} />
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-1">
              <div className="px-3 pb-1 text-[11.5px] font-semibold tracking-[0.02em] text-[var(--muted)]">
                {group.title}
              </div>
              {group.items.map(({ id, label, Icon }) => {
                const active = tab === id
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(id)}
                    className={cn(
                      "relative flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-slot)] px-3 text-left text-[13.5px] font-medium transition-colors motion-safe:active:scale-[0.985]",
                      active
                        ? "text-[var(--ink)]"
                        : "text-[var(--ink-secondary)] [@media(hover:hover)]:hover:bg-[var(--slot)]/80 [@media(hover:hover)]:hover:text-[var(--ink)]",
                    )}
                  >
                    <Icon size={16} className={active ? "text-[var(--accent-ink)]" : "text-[var(--muted)]"} />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {tab === "appearance" && <AppearanceBentoCard />}
          {tab === "home" && (
            <BentoCard title="首页卡片">
              <WidgetLayoutList />
            </BentoCard>
          )}
          {tab === "catalog" && <CatalogIconManager />}
          {tab === "rules" && <EmbeddedSettingTool toolKey="rules" />}
          {tab === "ai" && <AiProviderCard />}
          {tab === "notifications" && <NotificationCenterCard />}
          {tab === "webhooks" && <WebhookTokenCard />}
          {tab === "books" && <EmbeddedSettingTool toolKey="books" />}
          {tab === "data" && (
            <>
              <DataBackupCard />
              <DuplicateIgnoreRulesCard />
              <EmbeddedSettingTool toolKey="remote" />
            </>
          )}
          {tab === "account" && (
            <>
              <AccountSecurityCard />
              <EmbeddedSettingTool toolKey="devices" />
            </>
          )}
          {tab === "extensions" && <ExtensionsPanel />}
        </div>
      </div>
    </>
  )
}
