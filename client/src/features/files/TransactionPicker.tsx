import { useState } from "react"
import { ChevronRight } from "lucide-react"
import { BentoCard, CleanRow, MoneyText, Pager } from "@/components/bento"
import { Button, EmptyState, Input, useDebouncedValue } from "@/components/ui"
import { txTypeLabels } from "@/core"
import type { Transaction, TransactionsResponse } from "@/types/api"
import { fileError, useFileQuery } from "./api"

export function FileTransaction({ tx, select }: { tx: Transaction; select?: () => void }) {
  return (
    <CleanRow
      title={tx.remark || tx.category_name || txTypeLabels[tx.type]}
      sub={`${tx.occurred_on} · ${txTypeLabels[tx.type]} · ${tx.account_name} · #${tx.id}`}
      onClick={select}
    >
      <MoneyText value={tx.amount_cents} />
      {select && <ChevronRight size={16} aria-hidden />}
    </CleanRow>
  )
}

export function TransactionPicker({ select }: { select: (id: number) => void }) {
  const [text, setText] = useState("")
  const [page, setPage] = useState(1)
  const search = useDebouncedValue(text)
  const params = new URLSearchParams({ page: String(page), page_size: "10" })
  if (search.trim()) params.set("q", search.trim())
  const { data, isPending, error, refetch } = useFileQuery<TransactionsResponse>("transactions?" + params)
  return (
    <BentoCard title="选择要添加或查看票据的交易">
      <Input
        type="search" value={text} aria-label="搜索交易" placeholder="搜索备注、分类或账户"
        onChange={(e) => { setText(e.target.value); setPage(1) }}
      />
      <div className="mt-2">
        {isPending || text !== search ? <p role="status">正在查找交易…</p>
          : error ? <EmptyState kind="failed" title={fileError(error)} action={<Button onClick={() => refetch()}>重试</Button>} />
          : data.items.length ? data.items.map((tx) => (
            <FileTransaction key={tx.id} tx={tx} select={() => select(tx.id)} />
          )) : <EmptyState kind="no-results" title={search ? "没有匹配的交易" : "还没有交易，请先记一笔"} />}
        <Pager page={page} size={10} total={data?.total} onChange={setPage} />
      </div>
    </BentoCard>
  )
}
