import {
  ArrowRightLeft, BookOpen, CalendarDays, CalendarRange, CalendarSync, ChartNoAxesCombined, ChartPie, CloudUpload,
  Coins, CreditCard, FileChartColumn, FileChartPie, GitFork, HandCoins, History, Landmark, ListFilter, MessageCircleQuestion,
  MonitorSmartphone, Paperclip, PiggyBank, Repeat, ScanLine, Split, StickyNote, Tags, Trash2, TrendingUp, Users,
} from "lucide-react"
import { modules, type ToolSlot } from "./modules"

export const catalog = [
  { key: "ask", feature: "insights", slot: "AskTool", group: "常用功能", label: "智能查账", hint: "自然语言问账本，按分类与时间速查", aliases: "AI 自然语言查账 问账本 消费查询", Icon: MessageCircleQuestion },
  { key: "cards", group: "常用功能", label: "信用卡账单", hint: "查看账期、最低还款和到期日", aliases: "信用卡还款 已出账 未出账 欠款", Icon: CreditCard },
  { key: "bank", group: "常用功能", label: "银行账单与对账", hint: "导入银行流水，核对漏记和差额", aliases: "银行卡 银行导入 账单导入 CSV XLSX Excel 智能对账", Icon: Landmark },

  { key: "cashflow", feature: "analytics", slot: "CashFlowTool", group: "统计与报表", label: "资金流向", hint: "查看收入来源、支出与储蓄去向", aliases: "桑基图 资金来源 资金去向 流向 统计", Icon: GitFork },
  { key: "calendar", feature: "analytics", slot: "CalendarTool", group: "统计与报表", label: "收支日历", hint: "按日或按月浏览收支热力与明细", aliases: "日历 热力图 每日收支 补记 统计", Icon: CalendarDays },
  { key: "networth", feature: "analytics", slot: "NetWorthTool", group: "统计与报表", label: "净值走势", hint: "追踪总资产、负债与净资产变化", aliases: "净资产 资产曲线 历史净值 财富 统计", Icon: ChartNoAxesCombined },
  { key: "tags", feature: "analytics", slot: "TagStatsTool", group: "统计与报表", label: "标签统计", hint: "按标签汇总收支占比并下钻流水", aliases: "标签分析 #标签 消费排行 统计", Icon: Tags },
  { key: "report", feature: "insights", slot: "ReportTool", group: "统计与报表", label: "月度报告", hint: "自动汇总月度收支、异常与重复扣款", aliases: "自动月报 消费异常 重复扣款 月报 统计", Icon: FileChartPie },
  { key: "forecast", feature: "insights", slot: "ForecastTool", group: "统计与报表", label: "现金流预测", hint: "结合固定扣款与历史节奏预估月末结余", aliases: "余额预测 资金预测 固定支出 统计", Icon: TrendingUp },
  { key: "yearly", group: "统计与报表", label: "年度报告", hint: "回顾全年收支，导出 PDF", aliases: "年报 年度财务报告 打印", Icon: FileChartColumn },

  { key: "goals", feature: "plans", slot: "GoalsTool", group: "预算与借贷", label: "储蓄目标", hint: "设定存钱目标，记录存入与达成进度", aliases: "存钱 攒钱 目标进度 储蓄计划", Icon: PiggyBank },
  { key: "subscriptions", feature: "plans", slot: "SubscriptionsTool", group: "预算与借贷", label: "订阅管理", hint: "管理会员续费周期与扣款提醒", aliases: "自动续费 会员 周期扣费 订阅提醒", Icon: CalendarSync },
  { key: "rollover", feature: "plans", slot: "RolloverTool", group: "预算与借贷", label: "预算结转", hint: "将上月剩余预算结转至下月额度", aliases: "结转 预算结余 下月预算", Icon: ArrowRightLeft },
  { key: "installments", feature: "liabilities", slot: "InstallmentsTool", group: "预算与借贷", label: "分期计划", hint: "管理消费分期期数与每期还款进度", aliases: "分期付款 账单分期 白条 花呗 还款 负债", Icon: CalendarRange },
  { key: "lendings", feature: "liabilities", slot: "LendingsTool", group: "预算与借贷", label: "往来借条", hint: "记录借出、借入往来与收还款进度", aliases: "借钱 借款 借出 借入 应收 应付 借条 负债", Icon: HandCoins },

  { key: "templates", feature: "ledger", slot: "TemplatesTool", group: "记账与整理", label: "记账模板", hint: "管理常用快捷模板，一键快速入账", aliases: "模板 常用消费 快捷记账", Icon: StickyNote },
  { key: "recurring", feature: "ledger", slot: "RecurringTool", group: "记账与整理", label: "周期记账", hint: "设置按月、按周自动执行的固定流水", aliases: "定期记账 自动记账 固定收支 周期规则", Icon: Repeat },
  { key: "shopping", group: "记账与整理", label: "小票商品识别", hint: "拆分商品明细，关联家庭库存", aliases: "购物 拍照 扫描 物品 AI", Icon: ScanLine },
  { key: "files", group: "记账与整理", label: "交易附件", hint: "保存小票、发票和支付截图", aliases: "票据 图片 凭证 上传", Icon: Paperclip },
  { key: "rules", group: "记账与整理", label: "商户分类规则", hint: "按商户名称自动选择分类", aliases: "商家 自动分类 匹配", Icon: ListFilter },
  { key: "splits", group: "记账与整理", label: "一笔多分类", hint: "把一笔交易拆分到多个分类", aliases: "拆账 分类拆分", Icon: Split },
  { key: "sharing", group: "记账与整理", label: "报销与 AA 分摊", hint: "记录垫付、应收款和回款进度", aliases: "多人 分账 共同消费 AA制", Icon: Users },
  { key: "history", group: "记账与整理", label: "修改历史", hint: "查看交易修改记录并预览回滚", aliases: "历史版本 回滚 审计 变更记录 撤销", Icon: History },
  { key: "trash", feature: "history", slot: "TrashTool", group: "记账与整理", label: "回收站", hint: "找回", aliases: "30 天内已删除的交易或永久清除 删除 找回 恢复 误删", Icon: Trash2 },

  { key: "fx", feature: "assets", slot: "FxTool", group: "资产、账本与安全", label: "外币与汇率", hint: "换算外币记账与维护多币种汇率", aliases: "外币 汇兑 汇率 多币种", Icon: Coins },
  { key: "portfolio", feature: "assets", slot: "PortfolioTool", group: "资产、账本与安全", label: "投资持仓", hint: "追踪股票基金持仓成本与浮动盈亏", aliases: "投资 组合 理财 股票 基金 持仓 资产", Icon: ChartPie },
  { key: "books", group: "资产、账本与安全", label: "账本与成员", hint: "切换账本，管理家庭共享权限", aliases: "多账本 邀请 协作", Icon: BookOpen },
  { key: "devices", group: "资产、账本与安全", label: "登录设备", hint: "查看会话和同步时间，远程退出", aliases: "多设备管理 安全 登出", Icon: MonitorSmartphone },
  { key: "remote", group: "资产、账本与安全", label: "远程备份", hint: "管理 WebDAV 和 S3 备份", aliases: "云端 恢复 数据", Icon: CloudUpload },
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

export function searchTarget(entry: ToolEntry, _query: string) {
  return entry.path
}
