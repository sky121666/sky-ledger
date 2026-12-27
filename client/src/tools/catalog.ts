import {
  Bell, BookOpen, CalendarRange, ChartPie, CloudUpload,
  Coins, CreditCard, History, KeyRound, Landmark, ListFilter, MessageCircleQuestion,
  MonitorSmartphone, PiggyBank, Repeat, ScanLine, Split, StickyNote, Tags, Users,
} from "lucide-react"
import { modules, type ToolSlot } from "./modules"

export const catalog = [
  { key: "ask", feature: "insights", slot: "AskTool", group: "查账报表", label: "智能查账", hint: "直接打字问花销，马上出结果", aliases: "AI 自然语言查账 问账本 消费查询", Icon: MessageCircleQuestion },
  { key: "bank", group: "查账报表", label: "导入账单", hint: "导入微信/支付宝/银行账单，自动核对", aliases: "银行卡 银行导入 银行对账 账单导入 CSV XLSX Excel 智能对账", Icon: Landmark },

  { key: "templates", feature: "ledger", slot: "TemplatesTool", group: "快捷记账", label: "记账模板", hint: "保存常花项目，点一下直接记账", aliases: "模板 常用消费 快捷记账", Icon: StickyNote },
  { key: "recurring", feature: "ledger", slot: "RecurringTool", group: "快捷记账", label: "周期与订阅", hint: "自动记房租水电，提醒会员续费", aliases: "周期记账 定期记账 自动记账 固定收支 周期规则 订阅管理 自动续费 会员 周期扣费 订阅提醒", Icon: Repeat },
  { key: "shopping", group: "快捷记账", label: "小票商品识别", hint: "拍小票拆出每件商品，同步记入物品", aliases: "购物 拍照 扫描 物品 AI", Icon: ScanLine },
  { key: "webhooks", feature: "settings", slot: "WebhooksTool", group: "快捷记账", label: "快捷指令 Webhook", hint: "配合手机快捷指令，敲背面就能记账", aliases: "webhook token 令牌 快捷指令 背面轻点 自动化 API", Icon: KeyRound },

  { key: "cards", group: "借贷往来", label: "信用卡账单", hint: "看本期账单、最低还款和还款日", aliases: "信用卡还款 已出账 未出账 欠款", Icon: CreditCard },
  { key: "liabilities", feature: "liabilities", slot: "LiabilitiesTool", group: "借贷往来", label: "分期借贷", hint: "管分期还款、借钱给别人和向别人借钱", aliases: "分期计划 分期付款 账单分期 白条 花呗 还款 往来借条 分期与借条 借钱 借款 借出 借入 应收 应付 借条 负债", Icon: CalendarRange },
  { key: "sharing", group: "借贷往来", label: "报销与 AA 分摊", hint: "记录垫付和多人 AA，追踪谁还没转钱", aliases: "多人 分账 共同消费 AA制", Icon: Users },

  { key: "goals", feature: "plans", slot: "GoalsTool", group: "资产储蓄", label: "储蓄目标", hint: "定存钱目标，看攒了多少", aliases: "存钱 攒钱 目标进度 储蓄计划", Icon: PiggyBank },
  { key: "portfolio", feature: "assets", slot: "PortfolioTool", group: "资产储蓄", label: "投资持仓", hint: "记股票基金买入卖出，看盈亏", aliases: "投资 组合 理财 股票 基金 持仓 资产", Icon: ChartPie },
  { key: "fx", feature: "assets", slot: "FxTool", group: "资产储蓄", label: "外币与汇率", hint: "记外币花销，查换算汇率", aliases: "外币 汇兑 汇率 多币种", Icon: Coins },

  { key: "catalog", feature: "settings", slot: "CatalogTool", group: "账目整理", label: "分类与标签", hint: "管理收支分类、图标和标签", aliases: "分类 标签 图标 支出分类 收入分类", Icon: Tags },
  { key: "rules", group: "账目整理", label: "商户分类规则", hint: "记住常用商家，下次自动选分类", aliases: "商家 自动分类 匹配 重复提醒", Icon: ListFilter },
  { key: "splits", group: "账目整理", label: "一笔多分类", hint: "一笔花销拆到多个分类里记", aliases: "拆账 分类拆分", Icon: Split },
  { key: "history", group: "账目整理", label: "历史与回收", hint: "找回 30 天内删掉的账，或撤销误改", aliases: "修改历史 历史版本 回滚 审计 变更记录 撤销 回收站 删除 找回 恢复 误删", Icon: History },

  { key: "books", group: "账本安全", label: "账本与成员", hint: "切换不同账本，邀请家人一起记账", aliases: "多账本 邀请 协作", Icon: BookOpen },
  { key: "devices", group: "账本安全", label: "登录设备", hint: "看哪些设备登着账号，随时远程退出", aliases: "多设备管理 安全 登出", Icon: MonitorSmartphone },
  { key: "remote", group: "账本安全", label: "远程备份", hint: "把账本数据自动备份到 WebDAV 或 S3", aliases: "云端 恢复 数据", Icon: CloudUpload },
  { key: "notifications", feature: "settings", slot: "NotificationsTool", group: "账本安全", label: "消息通知", hint: "用 Bark、邮件或 Webhook 收账单提醒", aliases: "通知 提醒 推送 Bark 邮件 预算预警 到期", Icon: Bell },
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
  if (entry.key === "recurring" && /订阅|会员|续费/.test(normalized)) return `${entry.path}?tab=subscriptions`
  if (entry.key === "liabilities") return /借|应收|应付/.test(normalized) ? "/liabilities?tab=lendings" : "/liabilities"
  if (entry.key === "history" && /回收|删除|误删|找回|恢复/.test(normalized)) return `${entry.path}?tab=trash`
  return entry.path
}
