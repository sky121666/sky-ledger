import { MoneyText } from "@/components/bento"
import { InspectorDrawer } from "@/components/blocks"
import { Button } from "@/components/ui"
import { txTypeLabels, useApp } from "@/core"
import { useSyncStatus } from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { filtersFromParams, useTransactionsQuery } from "./query"
import { canEditTransaction, pendingTransaction } from "./editing"

interface DetailProps {
  month: string
  preview: Partial<Transaction>
  close: () => void
}

export function RecentTransactionDetail(props: DetailProps) {
  const id = props.preview.id
  const local = useSyncStatus().items.find((item) => id && (item.temp_id ?? item.transaction_id) === id)
  if (local || !id || id < 0) {
    return <TransactionDetail {...props} match={local && pendingTransaction(local)} />
  }
  return <MonthlyTransactionDetail {...props} />
}

function MonthlyTransactionDetail({ month, preview, close }: DetailProps) {
  // 最近交易和月明细按同一顺序倒排，仅用 ID 匹配，避免用摘要覆盖标签、退款关联或版本。
  const { data, isFetching, refetch } = useTransactionsQuery(filtersFromParams(new URLSearchParams(), month), 1)
  const match = data?.items?.find((item) => item.id === preview.id && !item._pending)
  return <TransactionDetail preview={preview} close={close} match={match} isFetching={isFetching} retry={refetch} />
}

function TransactionDetail({ preview, close, match, isFetching, retry }: Omit<DetailProps, "month"> & {
  match?: Transaction
  isFetching?: boolean
  retry?: () => void
}) {
  const { editTransaction } = useApp()
  const full = match && match.id === preview.id && canEditTransaction(match) ? match : undefined
  const tx = full ?? preview
  const account = tx.type === "transfer" ? `${tx.account_name || "转出账户"} → ${tx.to_account_name || "转入账户"}` : tx.account_name
  const fields = [
    ["日期", tx.occurred_on], ["账户", account], ["分类", tx.category_name],
    ["备注", tx.remark], ["标签", tx.tags?.join(" · ")], ["统计", tx.exclude_from_stats ? "不计入收支" : ""],
  ]
  const actions = full && editTransaction ? (
    <Button className="w-full" variant="primary" size="lg" onClick={() => { close(); editTransaction(full) }}>
      编辑这笔
    </Button>
  ) : !full ? (
    <div className="flex items-center justify-between gap-3 text-[13px] text-[var(--muted)]">
      <span role="status">{isFetching ? "正在核对明细…" : "未能核对这笔交易，仅显示首页摘要。"}</span>
      {!isFetching && retry && <Button size="sm" onClick={() => retry()}>重试</Button>}
    </div>
  ) : null

  return (
    <InspectorDrawer open title="交易详情" onClose={close} footer={actions}>
      <div className="rounded-2xl bg-[var(--slot)] px-4 py-3">
        <p className="mb-1 text-[13px] text-[var(--muted)]">
          {tx.refund_of_id ? "退款 / 报销" : tx.type && txTypeLabels[tx.type]}{tx._pending && " · 待同步"}
        </p>
        <MoneyText value={tx.amount_cents} big className="wrap-anywhere" />
      </div>
      <dl className="mt-3 mb-0 divide-y divide-[var(--edge)] text-[13.5px]">
        {fields.map(([label, value]) => value && (
          <div key={label} className="flex justify-between gap-5 py-2.5">
            <dt className="shrink-0 text-[var(--muted)]">{label}</dt>
            <dd className="m-0 text-right wrap-anywhere text-[var(--ink)]">{value}</dd>
          </div>
        ))}
      </dl>
    </InspectorDrawer>
  )
}
