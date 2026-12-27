import { BentoCard, CleanRow } from "@/components/bento"
import { InspectorDrawer } from "@/components/blocks"
import { Field, Input, SegmentedControl } from "@/components/ui"
import { useApp } from "@/core"
import { WidgetLayoutList } from "@/features/widgetLayout"
import { useIsRailViewport } from "@/lib/useScrollFold"
import type { BrandMode, NavMode } from "@/types/api"
import { AboutUpdateCard } from "./AboutUpdateCard"
import { AccountSecurityCard } from "./AccountSecurityCard"
import { AiAutomationCard } from "./AiAutomationCard"
import { AiProviderCard } from "./AiProviderCard"
import type { SettingsSection } from "./AppearanceBentoCard"
import { BrandIconPicker } from "./BrandIconPicker"
import { DataBackupCard } from "./DataBackupCard"
import { InventoryStyleCard } from "./InventoryStyleCard"
import { SnapshotTimeMachineCard } from "./SnapshotTimeMachineCard"
import { ThemeStudioPanel } from "./ThemeStudioPanel"

const SECTION_TITLES: Record<SettingsSection, string> = {
  theme: "主题工坊",
  brand: "品牌与图标",
  layout: "卡片与导航布局",
  "ai-provider": "模型服务",
  "ai-auto": "自动归类",
  backup: "本地备份与重置",
  account: "账号与密码",
  server: "服务连接与加密",
  about: "关于与更新",
}

export function SettingsDrawerHost({ section, onClose }: { section: SettingsSection | null; onClose: () => void }) {
  const { prefs, update } = useApp()
  const isRailViewport = useIsRailViewport()
  const aiEnabled = prefs.ai_enabled !== false
  const effective = section && ((section === "ai-provider" || section === "ai-auto") && !aiEnabled) ? null : section

  const title = effective === "layout"
    ? (isRailViewport ? "卡片与导航布局" : "首页与卡片样式")
    : effective ? SECTION_TITLES[effective] : ""

  return (
    <InspectorDrawer
      open={effective !== null}
      title={title}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {effective === "theme" && <ThemeStudioPanel onClose={onClose} />}
        {effective === "brand" && (
          <div className="flex flex-col gap-4">
            <Field label="品牌名称">
              <Input
                key={prefs.brand_title}
                maxLength={24}
                aria-label="品牌名称"
                defaultValue={prefs.brand_title || "sky账本"}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  const title = e.currentTarget.value.trim() || "sky账本"
                  e.currentTarget.value = title
                  if (title !== prefs.brand_title) update({ brand_title: title })
                }}
              />
            </Field>
            <CleanRow title="品牌展示">
              <SegmentedControl<BrandMode>
                value={prefs.brand_mode}
                items={{ both: "图文", icon: "仅图", text: "仅字" }}
                onChange={(brand_mode) => update({ brand_mode })}
              />
            </CleanRow>
            <div className="flex flex-col gap-2">
              <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">品牌图标</span>
              <BrandIconPicker inline value={prefs.brand_icon} onChange={(brand_icon) => update({ brand_icon })} />
            </div>
          </div>
        )}

        {effective === "layout" && (
          <>
            {isRailViewport && (
              <BentoCard title="桌面导航">
                <CleanRow title="导航布局" sub="宽度 ≥ 960px 时生效">
                  <SegmentedControl<NavMode>
                    value={prefs.nav_mode}
                    items={{ top: "顶部", rail: "侧栏" }}
                    onChange={(nav_mode) => update({ nav_mode })}
                  />
                </CleanRow>
              </BentoCard>
            )}
            <BentoCard title="首页卡片">
              <WidgetLayoutList />
            </BentoCard>
            <InventoryStyleCard />
          </>
        )}

        {effective === "ai-provider" && <AiProviderCard inlineModal />}
        {effective === "ai-auto" && <AiAutomationCard />}
        {effective === "backup" && (
          <>
            <DataBackupCard />
            <SnapshotTimeMachineCard />
          </>
        )}
        {effective === "account" && <AccountSecurityCard section="account" />}
        {effective === "server" && <AccountSecurityCard section="server" />}
        {effective === "about" && <AboutUpdateCard />}
      </div>
    </InspectorDrawer>
  )
}
