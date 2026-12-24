import { lazy, Suspense } from "react"
import { ChevronRight } from "lucide-react"
import { Link } from "react-router-dom"
import { BentoCard, BentoSkeleton, CleanRow } from "@/components/bento"
import { tools, type ToolKey } from "@/tools/catalog"
import { SettingsSectionFold } from "./SettingsSectionFold"
import { InventoryStyleCard } from "./InventoryStyleCard"

// ToolContent 通过记账页引用设置，按需加载以避免静态循环依赖。
const ToolContent = lazy(() => import("@/tools/ToolContent").then((m) => ({ default: m.ToolContent })))

const LINKS = [
  { to: "/liabilities", title: "负债借贷", sub: "管理分期、借出与借入往来" },
  { to: "/inventory", title: "物品药箱", sub: "家庭物品、保质期与常备药提醒" },
  { to: "/tools", title: "功能中心", sub: "检索全部 15 项进阶与专项工具" },
]

export function EmbeddedSettingTool({ toolKey }: { toolKey: ToolKey }) {
  const entry = tools.find(({ key }) => key === toolKey)
  if (!entry) return null
  return (
    <div className="sky-embedded-tool">
      <Suspense fallback={<BentoSkeleton />}>
        <ToolContent entry={entry} />
      </Suspense>
    </div>
  )
}

export function ExtensionsPanel() {
  return (
    <>
      <BentoCard title="扩展功能与进阶工具">
        {LINKS.map(({ to, title, sub }) => (
          <Link key={to} to={to} aria-label={title} className="block rounded-[var(--radius-slot)] [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] transition-colors">
            <CleanRow title={title} sub={sub}>
              <ChevronRight size={16} aria-hidden="true" className="text-[var(--muted)]" />
            </CleanRow>
          </Link>
        ))}
      </BentoCard>
      <SettingsSectionFold title="物品卡片外观" sub="调整物品与药箱展示样式" defaultOpen={false} lazyMount>
        <InventoryStyleCard />
      </SettingsSectionFold>
    </>
  )
}
