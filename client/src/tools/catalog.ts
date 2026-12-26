import {
  Bell, BookOpen, CalendarRange, ChartPie, CloudUpload,
  Coins, CreditCard, FileChartPie, History, KeyRound, Landmark, ListFilter, MessageCircleQuestion,
  MonitorSmartphone, PiggyBank, Repeat, ScanLine, Split, StickyNote, Tags, Users,
} from "lucide-react"
import { modules, type ToolSlot } from "./modules"

export const catalog = [
  { key: "ask", feature: "insights", slot: "AskTool", group: "查账报表", label: "智能查账", hint: "自然语言问账本，按分类与时间速查", aliases: "AI 自然语言查账 问账本 消费查询", Icon: MessageCircleQuestion },
  { key: "bank", group: "查账报表", label: "导入账单", hint: "导入账单流水，支持核对漏记和差额", aliases: "银行卡 银行导入 银行对账 账单导入 CSV XLSX Excel 智能对账", Icon: Landmark },
  { key: "report", feature: "insights", slot: "ReportTool", group: "查账报表", label: "财务报告", hint: "查看月度自动报告与年度收支总览，支持导出 PDF", aliases: "自动月报 月度报告 月报 年度报告 年报 年度财务报告 消费异常 重复扣款 统计 PDF 打印", Icon: FileChartPie },

  { key: "templates", feature: "ledger", slot: "TemplatesTool", group: "快捷记账", label: "记账模板", hint: "管理常用快捷模板，一键快速入账", aliases: "模板 常用消费 快捷记账", Icon: StickyNote },
  { key: "recurring", feature: "ledger", slot: "RecurringTool", group: "快捷记账", label: "周期与订阅", hint: "管理定期自动流水与会员续费扣款提醒", aliases: "周期记账 定期记账 自动记账 固定收支 周期规则 订阅管理 自动续费 会员 周期扣费 订阅提醒", Icon: Repeat },
  { key: "shopping", group: "快捷记账", label: "小票商品识别", hint: "拆分商品明细，关联家庭库存", aliases: "购物 拍照 扫描 物品 AI", Icon: ScanLine },
  { key: "webhooks", feature: "settings", slot: "WebhooksTool", group: "快捷记账", label: "快捷指令 Webhook", hint: "iOS 快捷指令、背面轻点与外部记账令牌", aliases: "webhook token 令牌 快捷指令 背面轻点 自动化 API", Icon: KeyRound },

  { key: "cards", group: "借贷往来", label: "信用卡账单", hint: "查看账期、最低还款和到期日", aliases: "信用卡还款 已出账 未出账 欠款", Icon: CreditCard },
  { key: "liabilities", feature: "liabilities", slot: "LiabilitiesTool", group: "借贷往来", label: "分期借贷", hint: "统一管理消费分期、借入借款与借出应收", aliases: "分期计划 分期付款 账单分期 白条 花呗 还款 往来借条 分期与借条 借钱 借款 借出 借入 应收 应付 借条 负债", Icon: CalendarRange },
  { key: "sharing", group: "借贷往来", label: "报销与 AA 分摊", hint: "记录垫付、应收款和回款进度", aliases: "多人 分账 共同消费 AA制", Icon: Users },

  { key: "goals", feature: "plans", slot: "GoalsTool", group: "资产储蓄", label: "储蓄目标", hint: "设定存钱目标，记录存入与达成进度", aliases: "存钱 攒钱 目标进度 储蓄计划", Icon: PiggyBank },
  { key: "portfolio", feature: "assets", slot: "PortfolioTool", group: "资产储蓄", label: "投资持仓", hint: "追踪股票基金持仓成本与浮动盈亏", aliases: "投资 组合 理财 股票 基金 持仓 资产", Icon: ChartPie },
  { key: "fx", feature: "assets", slot: "FxTool", group: "资产储蓄", label: "外币与汇率", hint: "换算外币记账与维护多币种汇率", aliases: "外币 汇兑 汇率 多币种", Icon: Coins },

  { key: "catalog", feature: "settings", slot: "CatalogTool", group: "账目整理", label: "分类与标签", hint: "管理收支分类、图标与交易标签", aliases: "分类 标签 图标 支出分类 收入分类", Icon: Tags },
  { key: "rules", group: "账目整理", label: "商户分类规则", hint: "按商户名称自动选择分类与查重忽略", aliases: "商家 自动分类 匹配 重复提醒", Icon: ListFilter },
  { key: "splits", group: "账目整理", label: "一笔多分类", hint: "把一笔交易拆分到多个分类", aliases: "拆账 分类拆分", Icon: Split },
  { key: "history", group: "账目整理", label: "历史与回收", hint: "追溯修改记录预览回滚，找回 30 天内已删交易", aliases: "修改历史 历史版本 回滚 审计 变更记录 撤销 回收站 删除 找回 恢复 误删", Icon: History },

  { key: "books", group: "账本安全", label: "账本与成员", hint: "切换账本，管理家庭共享权限", aliases: "多账本 邀请 协作", Icon: BookOpen },
  { key: "devices", group: "账本安全", label: "登录设备", hint: "查看会话和同步时间，远程退出", aliases: "多设备管理 安全 登出", Icon: MonitorSmartphone },
  { key: "remote", group: "账本安全", label: "远程备份", hint: "管理 WebDAV 和 S3 备份", aliases: "云端 恢复 数据", Icon: CloudUpload },
  { key: "notifications", feature: "settings", slot: "NotificationsTool", group: "账本安全", label: "消息通知", hint: "管理 Bark、Webhook 与邮件提醒推送", aliases: "通知 提醒 推送 Bark 邮件 预算预警 到期", Icon: Bell },
] as const

export type ToolKey = (typeof catalog)[number]["key"]
export const tools = catalog.flatMap((item) => {
  const feature = "feature" in item ? item.feature : item.key
  const slot = ("slot" in item ? item.slot : "Tool") as ToolSlot
  const dir = `../features/${feature}`
  const load = modules[`${dir}/tool.ts`] ?? modules[`${dir}/index.ts`]
  return typeof load === "function" ? [{ ...item, feature, slot, path: `/tools/${item.key}`, load }] : []
})
export type ToolEntry = (typeof tools)[number]
export const hub = { label: "功能中心", path: "/tools" }

export const AI_TOOL_KEYS: ReadonlySet<ToolKey> = new Set(["ask"])
export function isAiTool(key: string): boolean {
  return AI_TOOL_KEYS.has(key as ToolKey)
}

export function selectTools(keys: readonly ToolKey[]) {
  return keys.flatMap((key) => tools.filter((item) => item.key === key))
}

export function searchTools(query: string) {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/)
  return tools.filter(({ key, group, label, hint, aliases }) => {
    const index = [key, group, label.replaceAll(" ", ""), hint, aliases].join(" ").toLowerCase()
    return terms.every((term) => index.includes(term))
  })
}

export function searchTarget(entry: ToolEntry, query: string) {
  const normalized = query.normalize("NFKC").trim()
  if (entry.key === "report" && /年|pdf|打印/i.test(normalized)) return `${entry.path}?tab=yearly`
  if (entry.key === "recurring" && /订阅|会员|续费/.test(normalized)) return `${entry.path}?tab=subscriptions`
  if (entry.key === "liabilities" && /借|应收|应付/.test(normalized)) return `${entry.path}?tab=lendings`
  if (entry.key === "history" && /回收|删除|误删|找回|恢复/.test(normalized)) return `${entry.path}?tab=trash`
  return entry.path
}
