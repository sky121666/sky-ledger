import { useState } from "react"
import { Link } from "react-router-dom"
import { BentoCard } from "@/components/bento"
import { Button } from "@/components/ui"
import { formatMoney, useApiQuery } from "@/core"
import type { History } from "./api"

export function ShoppingHistory() {
  const [page, setPage] = useState(1)
  const { data, isLoading, isFetching, error, refetch } = useApiQuery<History>("inventory/shopping?page=" + page)
  if (isLoading) return <p role="status">正在加载历史小票…</p>
  if (error) return <Button onClick={() => refetch()}>重新加载历史小票</Button>
  if (!data?.total) return null
  return (
    <BentoCard title="历史小票" className="mt-4">
      <p className="mb-1 text-xs text-[var(--muted)]">保留保存时的明细。后续修改交易或消耗库存不会改动小票。</p>
      {data.items.map(({ id, transaction_id, active, receipt: r }) => (
        <details key={id} className="border-b border-[var(--edge)] py-3 text-[13px] last:border-0">
          <summary className="cursor-pointer break-words">
            <strong className="float-right ml-2 tabular-nums">{formatMoney(r.amount_cents)}</strong>
            {r.occurred_on} · {r.merchant || r.items[0].name} · {r.items.length} 项{!active && " · 交易已删除"}
          </summary>
          <ul className="my-3 grid gap-2">
            {r.items.map((v, i) => <li key={i} className="flex justify-between gap-2">
              <span className="break-all">{v.name} × {v.quantity}{v.unit}{v.stock && " · 已入库"}</span>
              <span>{formatMoney(v.amount_cents)}</span>
            </li>)}
          </ul>
          <div className="flex flex-wrap justify-between gap-2 text-[var(--muted)]">
            <span>整单优惠 {formatMoney(r.discount_cents)}</span>
            {active && <Link to={`/tools/history?tx=${transaction_id}`} className="underline">查看交易记录</Link>}
          </div>
        </details>
      ))}
      {data.total > data.page_size && <div className="mt-3 flex items-center justify-end gap-3 text-sm">
        <Button size="sm" disabled={isFetching || page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
        {page} / {Math.ceil(data.total / data.page_size)}
        <Button size="sm" disabled={isFetching || page * data.page_size >= data.total} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </BentoCard>
  )
}
