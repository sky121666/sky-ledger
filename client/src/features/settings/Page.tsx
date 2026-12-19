import { useState } from "react"
import { BentoGrid, PageTopBar, ScrollFadeRow } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { AppearanceBentoCard } from "./AppearanceBentoCard"
import { CatalogIconManager } from "./CatalogIconManager"
import { AiProviderCard } from "./AiProviderCard"
import { BackupSecurityCard } from "./BackupSecurityCard"

type SettingsTab = "appearance" | "catalog" | "ai" | "data"

const TAB_ITEMS: Record<SettingsTab, string> = {
  appearance: "外观与首页",
  catalog: "分类与标签",
  ai: "AI 快记",
  data: "数据与安全",
}

export function Settings() {
  const [tab, setTab] = useState<SettingsTab>("appearance")
  return (
    <>
      <PageTopBar title="设置">
        <ScrollFadeRow>
          <SegmentedControl value={tab} items={TAB_ITEMS} onChange={setTab} />
        </ScrollFadeRow>
      </PageTopBar>
      <BentoGrid>
        {tab === "appearance" && <AppearanceBentoCard />}
        {tab === "catalog" && <CatalogIconManager />}
        {tab === "ai" && <AiProviderCard />}
        {tab === "data" && <BackupSecurityCard />}
      </BentoGrid>
    </>
  )
}
