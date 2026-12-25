import { useEffect, useState } from "react"
import { VerticalIndicator } from "@/RailSidebar"
import { useSearchParams } from "react-router-dom"
import { Bot, Database, Palette, Puzzle, ShieldCheck, Tags } from "lucide-react"
import { BentoCard, PageTopBar, ScrollFadeRow } from "@/components/bento"
import { cn } from "@/lib/utils"
import { WidgetLayoutList } from "@/features/widgetLayout"
import { AccountSecurityCard } from "./AccountSecurityCard"
import { AiAutomationCard } from "./AiAutomationCard"
import { AiProviderCard } from "./AiProviderCard"
import { AppearanceBentoCard } from "./AppearanceBentoCard"
import { CatalogIconManager } from "./CatalogIconManager"
import { DuplicateIgnoreRulesCard } from "./DuplicateIgnoreRulesCard"
import { DataBackupCard } from "./DataBackupCard"
import { EmbeddedSettingTool, ExtensionsPanel } from "./ExtensionsTab"
import { NotificationCenterCard } from "./NotificationCenterCard"
import { SettingsSectionFold } from "./SettingsSectionFold"
import { WebhookTokenCard } from "./WebhookTokenCard"

export { AiProviderCard }

type SettingsTab = "appearance" | "catalog" | "ai" | "extensions" | "data" | "account"

type NavItem = { id: SettingsTab; label: string; Icon: typeof Palette }
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  { title: "体验与分类", items: [
    { id: "appearance", label: "外观与显示", Icon: Palette },
    { id: "catalog", label: "分类与标签", Icon: Tags },
  ] },
  { title: "智能与扩展", items: [
    { id: "ai", label: "AI 设置", Icon: Bot },
    { id: "extensions", label: "扩展模块", Icon: Puzzle },
  ] },
  { title: "数据与安全", items: [
    { id: "data", label: "数据与备份", Icon: Database },
    { id: "account", label: "账号与安全", Icon: ShieldCheck },
  ] },
]

const LEGACY_TAB_MAP = {
  home: { tab: "appearance", fold: "home", title: "首页卡片布局", sub: "排序或隐藏首页卡片",
    content: <BentoCard title="首页卡片"><WidgetLayoutList /></BentoCard> },
  rules: { tab: "catalog", fold: "rules", title: "商户分类规则", sub: "按商户名称自动选择分类",
    content: <EmbeddedSettingTool toolKey="rules" /> },
  notifications: { tab: "ai", fold: "notifications", title: "消息通知", sub: "Webhook、Bark 与邮件提醒",
    content: <NotificationCenterCard /> },
  webhooks: { tab: "ai", fold: "webhooks", title: "快捷 Webhook", sub: "iOS 快捷指令与外部记账令牌",
    content: <WebhookTokenCard /> },
  books: { tab: "data", fold: "books", title: "账本与成员", sub: "多账本切换与家庭协作",
    content: <EmbeddedSettingTool toolKey="books" /> },
  remote: { tab: "data", fold: "remote", title: "远程备份", sub: "WebDAV 与 S3 云端备份",
    content: <EmbeddedSettingTool toolKey="remote" /> },
  devices: { tab: "account", fold: "devices", title: "登录设备", sub: "管理会话与远程退出",
    content: <EmbeddedSettingTool toolKey="devices" /> },
} as const
type Fold = keyof typeof LEGACY_TAB_MAP
const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items)

function revealSelectedTab(button: HTMLButtonElement | null) {
  const row = button?.closest<HTMLElement>("[data-settings-tabs]")
  if (!button || !row) return
  const viewport = row.getBoundingClientRect()
  if (!viewport.width) return
  const item = button.getBoundingClientRect()
  // 仅横向移动分组栏，避开 ScrollFadeRow 两端的淡出区域。
  const inset = Math.min(34, Math.max(0, (viewport.width - item.width) / 2))
  if (item.left < viewport.left) row.scrollLeft += item.left - viewport.left - inset
  else if (item.right > viewport.right) row.scrollLeft += item.right - viewport.right + inset
}

export function Settings() {
  const [params, setParams] = useSearchParams()
  const requested = params.get("tab") ?? ""
  const mapped = Object.hasOwn(LEGACY_TAB_MAP, requested) ? LEGACY_TAB_MAP[requested as Fold] : undefined
  const tab = mapped?.tab ?? ALL_ITEMS.find(({ id }) => id === requested)?.id ?? "appearance"
  const fold = mapped?.fold
  const [opened, setOpened] = useState<Partial<Record<Fold, boolean>>>(() => fold ? { [fold]: true } : {})
  useEffect(() => {
    if (fold) setOpened((prev) => prev[fold] ? prev : { ...prev, [fold]: true })
  }, [fold])
  const toggle = (key: Fold) => (open: boolean) => setOpened((prev) => ({ ...prev, [key]: open }))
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
                  key={id} type="button" role="tab" aria-selected={active}
                  ref={active ? revealSelectedTab : undefined}
                  onClick={() => setTab(id)}
                  className={cn(
                    "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors motion-safe:active:scale-[0.99]",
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
        <aside aria-label="设置导航" className="sticky top-[84px] flex w-[212px] shrink-0 flex-col gap-5 max-md:hidden">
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
                    key={id} type="button" aria-current={active ? "page" : undefined}
                    onClick={() => setTab(id)}
                    className={cn(
                      "relative flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-slot)] px-3 text-left text-[13.5px] font-medium transition-colors motion-safe:active:scale-[0.99]",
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
          {tab === "catalog" && <CatalogIconManager />}
          {tab === "ai" && <><AiProviderCard /><AiAutomationCard /></>}
          {tab === "extensions" && <ExtensionsPanel />}
          {tab === "data" && <><DataBackupCard /><DuplicateIgnoreRulesCard /></>}
          {tab === "account" && <AccountSecurityCard />}
          {Object.values(LEGACY_TAB_MAP).filter((item) => item.tab === tab).map(({ fold, title, sub, content }) => (
            <SettingsSectionFold key={fold} title={title} sub={sub} lazyMount={fold !== "home"}
              open={!!opened[fold]} onOpenChange={toggle(fold)}>
              {content}
            </SettingsSectionFold>
          ))}
        </div>
      </div>
    </>
  )
}
