import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ChevronRight, History, Plus } from "lucide-react"
import { BentoSkeleton, MoneyText, PageTopBar, Pager } from "@/components/bento"
import { Button, Card, CardTitle } from "@/components/ui"
import { useApiQuery } from "@/core"
import type { Account } from "@/types/api"
import { detail, listReports, reportPath, type Plan, type Report } from "./api"
import { BankImport } from "./BankImport"
import { BankReview } from "./BankReview"

function BankHistory({ accounts, saved, onSaved }: { accounts: Account[], saved?: Report, onSaved: (value?: Report) => void }) {
  const [page, setPage] = useState(1)
  const [id, setId] = useState(0)
  const list = useQuery({ queryKey: [reportPath, page], queryFn: () => listReports(page), enabled: !id && !saved, staleTime: 0, gcTime: 0 })
  const info = useQuery({ queryKey: [reportPath, "detail", id], queryFn: () => detail(id), enabled: !!id && !saved, staleTime: 0, gcTime: 0 })
  const current = saved || info.data
  if (current) return <BankReview key={current.id} accounts={accounts} report={current} onBack={() => { onSaved(); setId(0) }} onSaved={onSaved} />
  const query = id ? info : list
  return <Card className="gap-3">
    <CardTitle>对账记录</CardTitle>
    {query.isLoading && <BentoSkeleton compact />}
    {query.error && <div role="alert">{query.error.message} <Button size="sm" onClick={() => void query.refetch()}>重试</Button></div>}
    {!!id && <Button variant="ghost" onClick={() => setId(0)}>全部记录</Button>}
    {!id && list.data && <>
      {!list.data.items.length && <span className="text-[var(--muted)]">还没有确认过的对账记录</span>}
      {list.data.items.map((row) => (
        <button key={row.id} type="button" className="flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 text-left hover:bg-[var(--slot-hover)]"
          onClick={() => setId(row.id)}>
          <div className="grid gap-1 break-all">
            <strong>#{row.id} · {row.account_name}</strong>
            <span className="text-xs text-[var(--muted)]">{row.start_on} 至 {row.end_on}</span>
            <span>补录 {row.imported} 笔 · 差额 <MoneyText value={row.difference_cents} /></span>
          </div>
          <ChevronRight className="shrink-0" size={16} />
        </button>
      ))}
      <Pager page={page} size={12} total={list.data.total} onChange={setPage} />
    </>}
  </Card>
}

export function BankPage() {
  const [params] = useSearchParams()
  const [plan, setPlan] = useState<Plan>()
  const [saved, setSaved] = useState<Report>()
  const [history, setHistory] = useState(false)
  const query = useApiQuery<{ items: Account[] }>("accounts")
  const accounts = (query.data?.items || []).filter((a) => !a.is_archived)
  const requested = Number(params.get("account"))
  const initial = accounts.find((a) => a.id === requested)?.id
    ?? accounts.find((a) => a.type === "bank" || a.type === "credit")?.id
    ?? accounts[0]?.id
    ?? 0

  return <div className="grid min-w-0 gap-4 text-[13.5px]">
    <PageTopBar title="导入账单">
      {!plan && <Button variant="soft" onClick={() => { setSaved(undefined); setHistory(!history) }}>
        {history ? <><Plus size={16} />新建对账</> : <><History size={16} />对账记录</>}
      </Button>}
    </PageTopBar>
    {history ? <BankHistory accounts={accounts} saved={saved} onSaved={setSaved} /> : <>
      <div hidden={!!plan}>
        {query.isLoading && <BentoSkeleton compact />}
        {query.error && <div role="alert">{query.error.message} <Button onClick={() => void query.refetch()}>重试</Button></div>}
        {query.data && !accounts.length && <Card>请先创建一个可用账户，再导入银行账单。</Card>}
        {!!accounts.length && <BankImport key={initial} accounts={accounts} initial={initial} onPlan={setPlan} />}
      </div>
      {plan && <BankReview accounts={accounts} report={plan.report} plan={plan} onBack={() => setPlan(undefined)}
        onSaved={(result) => { setPlan(undefined); setSaved(result); setHistory(true) }} />}
    </>}
  </div>
}
