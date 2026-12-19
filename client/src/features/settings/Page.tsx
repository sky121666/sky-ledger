import { BentoGrid, PageTopBar } from "@/components/bento"
import { Button } from "@/components/ui"
import { logout } from "./api"
import { AppearanceBentoCard } from "./AppearanceBentoCard"
import { CatalogIconManager } from "./CatalogIconManager"
import { AiProviderCard } from "./AiProviderCard"
import { BackupSecurityCard } from "./BackupSecurityCard"

export function Settings() {
  return (
    <>
      <PageTopBar title="设置与外观">
        <Button onClick={logout}>退出登录</Button>
      </PageTopBar>
      <BentoGrid>
        <AppearanceBentoCard />
        <CatalogIconManager />
        <AiProviderCard />
        <BackupSecurityCard />
      </BentoGrid>
    </>
  )
}
