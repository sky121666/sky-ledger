import { Fragment } from "react"
import { MoneyText } from "@/components/bento"
import { types } from "@/core"
import type { Transaction } from "@/types/api"

const labels = {
  type: "类型",
  amount_cents: "金额",
  account_id: "账户",
  to_account_id: "转入",
  category_id: "分类",
  occurred_on: "日期",
  remark: "备注",
  tags: "标签",
  exclude_from_stats: "计入统计",
  external_source: "来源",
  external_ref: "外部单号",
  refund_of_id: "关联支出",
  suspect_of_id: "疑似重复",
}
type Field = keyof typeof labels
const fields = Object.keys(labels) as Field[]

export const localTime = (iso: string) => new Date(iso).toLocaleString("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
})

function value(t: Transaction, key: Field) {
  switch (key) {
    case "type": return types[t.type]
    case "amount_cents": return <MoneyText value={t.amount_cents} />
    case "account_id": return t.account_name + " #" + t.account_id
    case "to_account_id": return t.to_account_id ? t.to_account_name + " #" + t.to_account_id : "—"
    case "category_id": return t.category_id ? t.category_name + " #" + t.category_id : t.refund_of_id ? "随原支出" : "未分类"
    case "tags": return t.tags?.join("、") || "—"
    case "exclude_from_stats": return t.exclude_from_stats ? "否" : "是"
    case "refund_of_id":
    case "suspect_of_id": return t[key] ? "#" + t[key] : "—"
    default: return t[key] || "—"
  }
}

export function Entry({ tx }: { tx: Transaction }) {
  return <div className="grid min-w-0 gap-1 text-[13px] [overflow-wrap:anywhere]">
    <strong className="font-medium">{tx.remark || tx.category_name || types[tx.type]} · #{tx.id}</strong>
    <div className="text-[var(--muted)]">{tx.occurred_on} · {tx.account_name}
      {tx.to_account_id && <> → {tx.to_account_name}</>} · {types[tx.type]} <MoneyText value={tx.amount_cents} />
      {tx.refund_of_id && <> · 关联支出 #{tx.refund_of_id}</>}
    </div>
  </div>
}

export function Fields({ before, after, changes, preview }: {
  before: Transaction | null
  after: Transaction
  changes?: string[]
  preview?: boolean
}) {
  const visible = fields.filter(key => {
    if (changes) return changes.includes(key)
    if (!before) return key === "exclude_from_stats" || key === "category_id" || Boolean(after[key]) && (key !== "tags" || after.tags.length > 0)
    return key !== "suspect_of_id" && JSON.stringify(before[key]) !== JSON.stringify(after[key])
  })
  if (!visible.length) return <span className="text-xs text-[var(--muted)]">交易字段未变，已更新版本</span>
  return <div role="group" aria-label={preview ? "预览字段" : "变更字段"} className={`grid min-w-0 gap-x-3 gap-y-2 rounded-xl bg-[var(--slot)] p-3 text-[13px] [overflow-wrap:anywhere] ${
    before ? "grid-cols-[auto_1fr_1fr]" : "grid-cols-[auto_1fr]"
  }`}>
    {before && <div className="contents text-xs text-[var(--muted)]">
      <span>字段</span><span>{preview ? "当前" : "修改前"}</span><span>{preview ? "回滚后" : "修改后"}</span>
    </div>}
    {visible.map(key => <Fragment key={key}>
      <span className="text-[var(--muted)]">{labels[key]}</span>
      {before && <span className="whitespace-pre-wrap">{value(before, key)}</span>}
      <span className="whitespace-pre-wrap">{value(after, key)}</span>
    </Fragment>)}
  </div>
}
