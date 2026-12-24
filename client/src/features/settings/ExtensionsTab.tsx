import { ChevronRight } from "lucide-react"
import { Link } from "react-router-dom"
import { BentoCard, CleanRow } from "@/components/bento"
import { tools, type ToolKey } from "@/tools/catalog"
import { ToolSlotView } from "@/tools/ToolSlotView"
import { SettingsSectionFold } from "./SettingsSectionFold"
import { InventoryStyleCard } from "./InventoryStyleCard"

const LINKS = [
  { to: "/tools/installments", title: "分期计划", sub: "管理分期期数与每期还款进度" },
  { to: "/tools/lendings", title: "往来借条", sub: "记录借出、借入与收还款进度" },
  { to: "/inventory", title: "物品药箱", sub: "家庭物品、保质期与常备药提醒" },
  { to: "/tools", title: "功能中心", sub: "检索全部独立分析、记账与专项工具" },
]

export function EmbeddedSettingTool({ toolKey }: { toolKey: ToolKey }) {
  const entry = tools.find(({ key }) => key === toolKey)
  if (!entry) return null
  return (
    <div className="sky-embedded-tool">
      <ToolSlotView entry={entry} />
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
