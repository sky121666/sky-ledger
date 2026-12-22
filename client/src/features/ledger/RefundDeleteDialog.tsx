import { useState } from "react"
import { MoneyText, Pager } from "@/components/bento"
import { Button, Input, ResponsiveModal, useDebouncedValue } from "@/components/ui"
import type { Transaction } from "@/types/api"
import { filtersFromParams, useTransactionsQuery } from "./api"

export type RefundAction = "delete" | "relink" | "keep_income"

function Entry({ item }: { item: Transaction }) {
  return <span className="break-words">
    {item.occurred_on} · {item.remark || item.category_name || `#${item.id}`} · {item.account_name} <MoneyText value={item.amount_cents} />
    {item.exclude_from_stats && " · 不计统计"}
  </span>
}

function TargetPicker({ source, target, onChange }: {
  source: Transaction
  target?: Transaction
  onChange: (t?: Transaction) => void
}) {
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const q = useDebouncedValue(search)
  const minimum = source.refunded_cents ?? 0
  const filters = { ...filtersFromParams(new URLSearchParams(), ""), q, type: "expense", min_amount_cents: String(minimum) }
  const { data, isLoading, isPlaceholderData, isError } = useTransactionsQuery(filters, page, 8)
  const eligible = data?.items.filter((t) => t.id > 0 && t.id !== source.id && !t._pending && t.updated_at &&
    t.type === "expense" && t.amount_cents - (t.refunded_cents ?? 0) >= minimum)
  return (
    <div className="grid gap-1.5">
      <Input value={search} aria-label="搜索新支出" placeholder="按备注、分类或账户搜索全部支出"
        onChange={(e) => { setSearch(e.target.value); setPage(1); onChange() }} />
      {isError ? <span role="alert">无法获取支出，请检查网络</span>
        : isLoading || isPlaceholderData || q !== search ? <span>正在查找支出…</span>
        : eligible?.length ? eligible.map((item) => (
          <button type="button" key={item.id} aria-pressed={target?.id === item.id}
            className="cursor-pointer rounded-xl border border-[var(--edge)] p-2 text-left aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)]"
            onClick={() => onChange(item)}>
            <Entry item={item} />
            <div className="text-[var(--muted)]">#{item.id} · {item.category_name || "未分类"} · 可退 <MoneyText value={item.amount_cents - (item.refunded_cents ?? 0)} /></div>
          </button>
        )) : <span>本页没有可退额度足够的其他支出</span>}
      <Pager page={page} total={data?.total} size={8} onChange={(next) => { setPage(next); onChange() }} />
    </div>
  )
}

export function RefundDeleteDialog({ transaction, refunds, busy, error, onSubmit, onClose }: {
  transaction: Transaction
  refunds: Transaction[]
  busy: boolean
  error: string
  onSubmit: (action: RefundAction, target?: Transaction) => void
  onClose: () => void
}) {
  const [choice, setChoice] = useState<RefundAction>()
  const [target, setTarget] = useState<Transaction>()
  const expense = transaction.exclude_from_stats ? 0 : transaction.amount_cents
  const offset = refunds.reduce((sum, refund) => sum + (refund.exclude_from_stats ? 0 : refund.amount_cents), 0)
  const net = expense - offset
  const actions = [
    ["delete", "一起删除", <>原支出和全部退款的余额变动都会撤销。净支出变化 <MoneyText signed value={-net} />，收入不变。</>],
    ["relink", "改关联到另一笔支出", <>退款继续冲减新支出的分类。净支出变化 <MoneyText signed value={-expense} />，收入不变。</>],
    ["keep_income", "保留为独立收入", <>退款不再冲减支出。净支出变化 <MoneyText signed value={-net} />，收入变化 <MoneyText signed value={offset} />。</>],
  ] as const
  const ready = !!choice && (choice !== "relink" || !!target)
  const label = choice === "delete" ? `一起删除 ${refunds.length + 1} 笔` : choice === "relink" ? "改关联并删除原支出" : choice === "keep_income" ? "保留收入并删除原支出" : "确认删除"
  return (
    <ResponsiveModal title="删除有关联退款的支出？" onClose={onClose} footer={
      <div className="grid gap-2">
        {error && <p className="m-0 text-[13px] text-[var(--danger)]" role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="soft" onClick={onClose} disabled={busy}>取消</Button>
          <Button variant="danger" loading={busy} disabled={!ready} onClick={() => choice && onSubmit(choice, target)}>{label}</Button>
        </div>
      </div>
    }>
      <div className="grid gap-3 text-[13px]">
        <div><strong>原支出　</strong><Entry item={transaction} /></div>
        <div className="grid gap-1.5 rounded-xl bg-[var(--slot)] p-3">
          <strong>关联退款 / 报销 {refunds.length} 笔，共 <MoneyText value={transaction.refunded_cents} /></strong>
          {refunds.map((t) => <Entry key={t.id} item={t} />)}
        </div>
        <div>当前合计净支出 <MoneyText value={net} />。下方按全部日期计算，保留的退款沿用原统计设置，只有删除的交易会回滚余额。</div>
        <fieldset disabled={busy} className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1.5 font-medium">请选择退款处理方式</legend>
          {actions.map(([key, title, detail]) => (
            <label key={key} className="flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--edge)] p-2.5 has-[:checked]:border-[var(--accent)]">
              <input type="radio" name="refundAction" checked={choice === key} onChange={() => { setChoice(key); setTarget(undefined) }} className="mt-1 accent-[var(--accent)]" />
              <span><strong>{title}</strong><span className="block text-[12px] text-[var(--muted)]">{detail}</span></span>
            </label>
          ))}
          {choice === "relink" && <TargetPicker source={transaction} target={target} onChange={setTarget} />}
        </fieldset>
      </div>
    </ResponsiveModal>
  )
}
