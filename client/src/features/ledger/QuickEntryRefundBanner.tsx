import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui"
import { MoneyText } from "@/components/bento"
import type { Account, Category, OutboxItem, Transaction } from "@/types/api"

export function buildQuickMeta(args: {
  isRefund: boolean
  accounts: Account[]
  categories: Category[]
  accountId: number | null
  toAccountId: number | null
  categoryId: number | null
  refundSource?: Transaction
  initial?: Partial<Transaction>
}): OutboxItem["meta"] {
  const { isRefund, accounts, categories, accountId, toAccountId, categoryId, refundSource, initial } = args
  const base = {
    account_name: accounts.find((a) => a.id === accountId)?.name,
    to_account_name: accounts.find((a) => a.id === toAccountId)?.name,
  }
  if (isRefund) {
    return {
      ...base,
      inherited_category_id: refundSource?.category_id ?? initial?.category_id ?? null,
      category_name: refundSource?.category_name ?? initial?.category_name ?? "",
      category_icon: refundSource?.category_icon ?? initial?.category_icon ?? "",
    }
  }
  const cat = categories.find((c) => c.id === categoryId)
  return { ...base, category_name: cat?.name, category_icon: cat?.icon }
}

export function withArchivedAccounts(
  rawAccounts: Account[],
  aId?: number | null,
  aName?: string,
  bId?: number | null,
  bName?: string,
): Account[] {
  const out = [...rawAccounts]
  const ensure = (id?: number | null, name?: string) => {
    if (!id || out.some((a) => a.id === id)) return
    out.push({ id, name: `${name || "原账户"} (已归档)`, type: "other", icon: "wallet", initial_balance_cents: 0, balance_cents: 0, credit_limit_cents: 0, note: "", is_archived: true, sort_order: 999 })
  }
  ensure(aId, aName)
  ensure(bId, bName)
  return out
}

export function QuickEntryRefundBanner({
  refundSource,
  editingExpense,
  onStartRefund,
}: {
  refundSource?: Transaction
  editingExpense?: Transaction
  onStartRefund?: (tx: Transaction) => void
}) {
  if (refundSource) {
    const refunded = refundSource.refunded_cents ?? 0
    const remaining = Math.max(0, refundSource.amount_cents - refunded)
    return (
      <div className="mb-3 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--accent-ink)]">
        <div className="flex items-center gap-1.5 font-semibold">
          <RotateCcw size={13.5} />
          <span>冲减原支出：{refundSource.remark || refundSource.category_name || "支出记录"}</span>
        </div>
        <div className="mt-0.5 tabular-nums opacity-85">
          原额 <MoneyText value={refundSource.amount_cents} />
          {refunded > 0 && <> · 已退 <MoneyText value={refunded} /></>}
           · 可退 <MoneyText value={remaining} />
        </div>
      </div>
    )
  }

  if (!editingExpense || editingExpense.type !== "expense" || !editingExpense.id || editingExpense.id < 0 || !onStartRefund) {
    return null
  }
  const refunded = editingExpense.refunded_cents ?? 0
  const remaining = Math.max(0, editingExpense.amount_cents - refunded)
  return (
    <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/65 px-3.5 py-2">
      <div className="min-w-0 text-[12px] text-[var(--muted)] tabular-nums">
        {refunded > 0 ? <>已退款/报销 <MoneyText value={refunded} /> · 剩余 <MoneyText value={remaining} /></> : "退货、垫付收回或报销可关联冲减"}
      </div>
      {remaining > 0 && (
        <Button variant="soft" size="sm" onClick={() => onStartRefund(editingExpense)} className="shrink-0 rounded-full">
          <RotateCcw size={13} />
          <span>发起退款 / 报销</span>
        </Button>
      )}
    </div>
  )
}
