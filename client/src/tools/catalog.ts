import {
  BookOpen, ChartNoAxesCombined, CloudUpload, CreditCard, FileChartColumn, History, Landmark, ListFilter,
  MonitorSmartphone, Paperclip, PiggyBank, ScanLine, Split, Users, WalletCards,
} from "lucide-react"
import { modules } from "./modules"

export const catalog = [
  { key: "cards", group: "常用功能", label: "信用卡账单", hint: "查看账期、最低还款和到期日", aliases: "信用卡还款 已出账 未出账 欠款", Icon: CreditCard },
  { key: "bank", group: "常用功能", label: "银行账单与对账", hint: "导入银行流水，核对漏记和差额", aliases: "银行卡 银行导入 账单导入 CSV XLSX Excel 智能对账", Icon: Landmark },
  { key: "insights", group: "常用功能", label: "智能查账与月报", hint: "查询消费异常，预测现金流", aliases: "AI 自然语言查账 重复扣款 统计 现金流预测", Icon: ChartNoAxesCombined },
  { key: "shopping", group: "账务核对与整理", label: "小票商品识别", hint: "拆分商品明细，关联家庭库存", aliases: "购物 拍照 扫描 物品 AI", Icon: ScanLine },
  { key: "files", group: "账务核对与整理", label: "交易附件", hint: "保存小票、发票和支付截图", aliases: "票据 图片 凭证 上传", Icon: Paperclip },
  { key: "rules", group: "账务核对与整理", label: "商户分类规则", hint: "按商户名称自动选择分类", aliases: "商家 自动分类 匹配", Icon: ListFilter },
  { key: "history", group: "账务核对与整理", label: "交易历史与回收站", hint: "查看修改记录，回滚或恢复交易", aliases: "撤销 删除 找回", Icon: History },
  { key: "plans", group: "预算、分摊与分析", label: "预算与储蓄计划", hint: "预算结转、储蓄目标和订阅管理", aliases: "存钱 自动续费 会员", Icon: PiggyBank },
  { key: "splits", group: "预算、分摊与分析", label: "一笔多分类", hint: "把一笔交易拆分到多个分类", aliases: "拆账 分类拆分", Icon: Split },
  { key: "sharing", group: "预算、分摊与分析", label: "报销与 AA 分摊", hint: "记录垫付、应收款和回款进度", aliases: "多人 分账 共同消费 AA制", Icon: Users },
  { key: "yearly", group: "预算、分摊与分析", label: "年度报告", hint: "回顾全年收支，导出 PDF", aliases: "年报 年度财务报告 打印", Icon: FileChartColumn },
  { key: "assets", group: "资产、账本与安全", label: "多币种与持仓", hint: "换算汇率，查看投资成本和收益", aliases: "外币 汇兑 资产 理财", Icon: WalletCards },
  { key: "books", group: "资产、账本与安全", label: "账本与成员", hint: "切换账本，管理家庭共享权限", aliases: "多账本 邀请 协作", Icon: BookOpen },
  { key: "devices", group: "资产、账本与安全", label: "登录设备", hint: "查看会话和同步时间，远程退出", aliases: "多设备管理 安全 登出", Icon: MonitorSmartphone },
  { key: "remote", group: "资产、账本与安全", label: "远程备份", hint: "管理 WebDAV 和 S3 备份", aliases: "云端 恢复 数据", Icon: CloudUpload },
] as const

export type ToolKey = (typeof catalog)[number]["key"]
export const tools = catalog.flatMap((item) => {
  const dir = `../features/${item.key}`
  const load = modules[`${dir}/tool.ts`] ?? modules[`${dir}/index.ts`]
  return typeof load === "function" ? [{ ...item, path: `/tools/${item.key}`, load }] : []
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

export function searchTarget({ key, path }: ToolEntry, query: string) {
  if (key === "history" && /回收|删除|找回|恢复/.test(query)) return `${path}?tab=trash`
  if (key === "plans") {
    if (/订阅|续费|会员/.test(query)) return `${path}?tab=subscriptions`
    if (/储蓄|存钱|目标/.test(query)) return `${path}?tab=goals`
  }
  return path
}
