import { useState } from "react"
import { ChevronRight } from "lucide-react"
import { BentoCard, CleanRow, EntityIcon, MoneyText, Pager } from "@/components/bento"
import { Button, Input, useDebouncedValue } from "@/components/ui"
import { types } from "@/core"
import { pageSize, useSplitOptions } from "./api"

export function TransactionPicker({ choose }: { choose: (id: number) => void }) {
  const [text, setText] = useState("")
  const [page, setPage] = useState(1)
  const [only, setOnly] = useState(false)
  const search = useDebouncedValue(text)
  const { data, isLoading, error, refetch } = useSplitOptions(page, search, only)
  const loading = isLoading || text !== search
  return (
    <BentoCard title="选择一笔收入或支出" action={
      <Button variant={only ? "accent" : "soft"} size="sm" aria-pressed={only}
        onClick={() => { setOnly(!only); setPage(1) }}>仅看已拆分</Button>
    }>
      <Input value={text} placeholder="搜索备注、原分类或账户" aria-label="搜索交易"
        onChange={(e) => { setText(e.target.value); setPage(1) }} />
      <div className="mt-2 text-[13px] text-[var(--muted)]">
        {loading ? <p role="status">正在查找交易…</p> : error ? (
          <p role="alert">{error.message} <Button size="sm" onClick={() => void refetch()}>重试</Button></p>
        ) : data?.items.length ? data.items.map((tx) => (
          <CleanRow key={tx.id} onClick={() => choose(tx.id)} icon={<EntityIcon name={tx.category_icon} />}
            title={tx.remark || tx.category_name || "未分类"}
            sub={`${tx.occurred_on} · ${tx.account_name} · ${types[tx.type]} #${tx.id}`}>
            <span className="grid gap-0.5 text-right">
              <MoneyText value={tx.amount_cents} className="text-[var(--ink)]" />
              {tx.split_count > 0 && <span className="text-[12px] text-[var(--accent-ink)]">已拆为 {tx.split_count} 项</span>}
            </span>
            <ChevronRight size={15} />
          </CleanRow>
        )) : (
          <p className="my-6 text-center">
            {search || only ? "没有符合条件的交易" : "暂无可拆分的交易。请选择金额至少为 0.02 元的普通收支。"}
          </p>
        )}
      </div>
      {page > 1 && !loading && !data?.items.length
        ? <Button variant="ghost" onClick={() => setPage(1)}>返回第一页</Button>
        : <Pager page={page} size={pageSize} total={data?.total} onChange={setPage} />}
    </BentoCard>
  )
}
