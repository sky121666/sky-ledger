import { useState } from "react"
import { ChevronRight } from "lucide-react"
import { BentoCard, Pager } from "@/components/bento"
import { Button, EmptyState, Input, useDebouncedValue } from "@/components/ui"
import type { TransactionsResponse } from "@/types/api"
import { pageSize, useHistoryRead } from "./api"
import { Entry } from "./HistoryFields"

export function HistoryPicker({ choose }: { choose: (tx: number) => void }) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")
  const query = useDebouncedValue(search)
  const filters = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  if (query.trim()) filters.set("q", query.trim())
  const list = useHistoryRead<TransactionsResponse>(`transactions?${filters}`)
  const items = list.data?.items.filter(t => t.id > 0 && !t._pending && t.updated_at)
  return <BentoCard title="选择一笔交易">
    <Input aria-label="搜索交易" placeholder="搜索备注、分类或账户" value={search}
      onChange={e => { setSearch(e.target.value); setPage(1) }} />
    <div className="mt-2 grid min-w-0 divide-y divide-[var(--edge)]">
      {list.error ? <div role="alert">{list.error.message} <Button size="sm" onClick={() => void list.refetch()}>重试</Button></div>
        : list.isLoading || query !== search ? <span role="status">正在查找交易…</span>
        : !items?.length ? <EmptyState size="card" kind="no-results" title="本页没有可查看的已同步交易" />
        : items.map(tx => <button key={tx.id} type="button" onClick={() => choose(tx.id)}
            className="flex cursor-pointer items-center justify-between gap-3 py-3 text-left hover:bg-[var(--slot)]">
            <Entry tx={tx} /><ChevronRight aria-hidden size={16} className="shrink-0 text-[var(--muted)]" />
          </button>)}
    </div>
    <Pager page={page} size={pageSize} total={list.data?.total} onChange={setPage} />
  </BentoCard>
}
