import { useSearchParams } from "react-router-dom"
import { Bell, Database, LayoutGrid, Palette, ShieldCheck, Sparkles, Tags, Webhook } from "lucide-react"
import { BentoCard, PageTopBar, ScrollFadeRow } from "@/components/bento"
import { cn } from "@/lib/utils"
import { ToolShortcuts } from "@/tools/Shortcuts"
import { WidgetLayoutList } from "@/features/widgetLayout"
import { AccountSecurityCard } from "./AccountSecurityCard"
import { AiProviderCard } from "./AiProviderCard"
import { AppearanceBentoCard } from "./AppearanceBentoCard"
import { CatalogIconManager } from "./CatalogIconManager"
import { DuplicateIgnoreRulesCard } from "./DuplicateIgnoreRulesCard"
import { DataBackupCard } from "./DataBackupCard"
import { NotificationCenterCard } from "./NotificationCenterCard"
import { WebhookTokenCard } from "./WebhookTokenCard"

export { AiProviderCard }

type SettingsTab = "appearance" | "home" | "catalog" | "ai" | "notifications" | "webhooks" | "data" | "account"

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
    title: "记账与智能",
    items: [
      { id: "catalog", label: "分类与标签", Icon: Tags },
      { id: "ai", label: "AI 快记", Icon: Sparkles },
      { id: "notifications", label: "消息通知", Icon: Bell },
      { id: "webhooks", label: "快捷 Webhook", Icon: Webhook },
    ],
  },
  {
    title: "数据与账号",
    items: [
      { id: "data", label: "数据与备份", Icon: Database },
      { id: "account", label: "账号与安全", Icon: ShieldCheck },
    ],
  },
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
      <PageTopBar title="设置">
        <ToolShortcuts items={["books", "devices", "remote"]} />
      </PageTopBar>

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
                    "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
                    active
                      ? "border-[var(--ink)]/15 bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-key)]"
                      : "border-[var(--edge)] bg-[var(--slot)]/75 text-[var(--muted)]",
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
                      "flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-3 text-left text-[13.5px] font-medium transition-colors",
                      active
                        ? "border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-key)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--slot)]/80 hover:text-[var(--ink)]",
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
          {tab === "ai" && <AiProviderCard />}
          {tab === "notifications" && <NotificationCenterCard />}
          {tab === "webhooks" && <WebhookTokenCard />}
          {tab === "data" && (
            <>
              <DataBackupCard />
              <DuplicateIgnoreRulesCard />
            </>
          )}
          {tab === "account" && <AccountSecurityCard />}
        </div>
      </div>
    </>
  )
}
