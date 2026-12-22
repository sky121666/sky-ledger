import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { ChevronRight } from "lucide-react"
import { CleanRow, MoneyText, Pager } from "@/components/bento"
import { Button, Card, CardTitle, Input, SegmentedControl, useDebouncedValue } from "@/components/ui"
import type { TransactionsResponse } from "@/types/api"
import { modes, useSharingQuery, type Summary } from "./api"

function ReadState({ loading, error, retry, empty }: {
  loading: boolean; error: Error | null; retry: () => void; empty: string
}) {
  return <div className="py-6 text-center text-sm text-[var(--muted)]">
    {error ? <div role="alert">{error.message} <Button size="sm" onClick={retry}>重试</Button></div> : loading ? "正在读取…" : empty}
  </div>
}

const size = 8

function ShareList({ select }: { select: (id: number) => void }) {
  const [status, setStatus] = useState<"open" | "settled">("open")
  const [page, setPage] = useState(1)
  const query = useSharingQuery<{ items: Summary[]; total: number }>(
    `transactions/sharing?status=${status}&page=${page}&page_size=${size}`,
  )
  return <Card className="gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle>回款进度</CardTitle>
      <SegmentedControl value={status} items={{ open: "待收款", settled: "已结清" }}
        onChange={(v) => { setStatus(v); setPage(1) }} />
    </div>
    <div>
      {query.data?.items.length ? query.data.items.map((row) =>
        <CleanRow key={row.transaction_id} onClick={() => select(row.transaction_id)}
          title={row.remark || row.category_name || row.account_name}
          sub={`${modes[row.mode]} · ${row.occurred_on} · #${row.transaction_id}`}>
          <div className="text-right text-xs text-[var(--muted)]">
            {row.remaining_cents > 0 && <div>待收 <MoneyText value={row.remaining_cents} className="text-sm text-[var(--accent-ink)]" /></div>}
            已收 <MoneyText value={row.received_cents} />
          </div>
          <ChevronRight size={15} />
        </CleanRow>)
        : <ReadState loading={query.isPending} error={query.error} retry={query.refetch}
          empty={status === "open" ? "暂无待收款项。选择一笔支出开始记录。" : "暂无已结清的计划"} />}
    </div>
    <Pager page={page} size={size} total={query.data?.total} onChange={setPage} />
  </Card>
}

function ExpenseList({ select }: { select: (id: number) => void }) {
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const q = useDebouncedValue(search)
  const params = new URLSearchParams({ type: "expense", page: String(page), page_size: String(size), q })
  const query = useSharingQuery<TransactionsResponse>("transactions?" + params)
  return <Card className="gap-3">
    <CardTitle>选择支出</CardTitle>
    <Input aria-label="搜索支出" placeholder="搜索备注、分类或账户" value={search}
      onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
    <div>
      {q === search && query.data?.items.length ? query.data.items.map((tx) =>
        <CleanRow key={tx.id} onClick={tx._pending || tx.id <= 0 ? undefined : () => select(tx.id)}
          title={tx.remark || tx.category_name || "未分类"}
          sub={`${tx.occurred_on} · ${tx.account_name} · #${tx.id}`}>
          <div className="text-right text-sm">
            <MoneyText value={tx.amount_cents} />
            <div className="text-xs text-[var(--muted)]">
              {tx._pending ? "待同步" : !!tx.refunded_cents && <>已退回 <MoneyText value={tx.refunded_cents} /></>}
            </div>
          </div>
          <ChevronRight size={15} />
        </CleanRow>)
        : <ReadState loading={query.isPending || q !== search} error={query.error} retry={query.refetch}
          empty={search ? "未找到匹配的支出" : "先记一笔支出，再设置报销或分摊。"} />}
    </div>
    <Pager page={page} size={size} total={query.data?.total} onChange={setPage} />
  </Card>
}

export function SharingLists() {
  const [, setParams] = useSearchParams()
  const select = (id: number) => setParams({ tx: String(id) })
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <ShareList select={select} />
    <ExpenseList select={select} />
  </div>
}
