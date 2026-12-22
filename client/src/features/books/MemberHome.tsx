import { useLayoutEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { LogOut, Plus, RefreshCw } from "lucide-react"
import { BentoCard, BentoGrid, CleanRow, MoneyText, Pager } from "@/components/bento"
import { Badge, Button, MonthPicker, useConfirm } from "@/components/ui"
import { client, invalidateDomainQueries, monthISO, notify, txTypeLabels, useApiQuery } from "@/core"
import { api } from "@/platform/bridge"
import { currentBook } from "@/platform/bookSession"
import type { AccountsResponse, AuthStatus, BudgetsResponse, TransactionsResponse } from "@/types/api"
import { roles, useAction } from "./api"
import { resetSessionDisplay } from "./sessionDisplay"
import { MemberEntry } from "./MemberEntry"

export function MemberHome({ user, verified }: { user: number; verified: boolean }) {
  useLayoutEffect(resetSessionDisplay, [])
  const status = useQuery<AuthStatus>({
    queryKey: ["status"], queryFn: () => api("auth/status"),
    refetchOnWindowFocus: "always", refetchInterval: 60_000, networkMode: "always",
  })
  const ask = useConfirm()
  const logout = useAction()
  const book = status.data?.book ?? currentBook()

  async function leave() {
    if (!await ask({
      title: "退出家庭账本？", description: "此设备将结束成员会话。再次加入需要账本所有者提供新的邀请码。", confirmLabel: "退出登录",
    })) return
    await api("auth/logout", "POST")
    window.dispatchEvent(new Event("expired"))
  }

  const allowed = verified && user === status.data?.user?.id && book.id === currentBook().id && book.role !== "owner"
  return (
    <main className="mx-auto min-h-dvh max-w-[1080px] px-4 pt-[calc(env(safe-area-inset-top)+24px)] pb-[calc(env(safe-area-inset-bottom)+36px)] md:px-8">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 break-all text-2xl font-bold">{book.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--muted)]">
            <span className="break-all">{status.data?.user?.display_name || "家庭成员"}</span>
            {book.role !== "owner" && <Badge tone="accent">{roles[book.role]}</Badge>}
          </div>
        </div>
        <Button size="sm" onClick={() => void logout.run(leave)} loading={logout.busy}><LogOut size={15} />退出登录</Button>
      </header>
      {logout.error && <p role="alert" className="text-sm text-[var(--danger)]">{logout.error}</p>}
      {allowed ? <MemberLedger editor={book.role === "editor"} /> : <p role="status">正在确认家庭账本权限…</p>}
    </main>
  )
}

function MemberLedger({ editor }: { editor: boolean }) {
  const [month, setMonth] = useState(monthISO)
  const [page, setPage] = useState(1)
  const [adding, setAdding] = useState(false)
  const accounts = useApiQuery<AccountsResponse>("accounts")
  const budget = useApiQuery<BudgetsResponse>(`budgets?month=${month}`)
  const ledger = useApiQuery<TransactionsResponse>(`transactions?month=${month}&page=${page}&page_size=20`)
  const active = accounts.data?.items?.filter(a => !a.is_archived) ?? []
  const tx = ledger.isPlaceholderData ? undefined : ledger.data
  const monthly = budget.isPlaceholderData ? undefined : budget.data?.monthly
  const error = accounts.error || ledger.error || budget.error
  const changeMonth = (next: string) => { setMonth(next); setPage(1) }

  return (
    <>
      <p className="text-sm text-[var(--muted)]">
        {editor ? "可联网新增交易。修改和删除请联系账本所有者。" : "你有只读权限，可查看账户、预算和交易。"}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <MonthPicker value={month} onChange={changeMonth} />
        <Button variant="icon" size="icon" aria-label="刷新账本" onClick={() => void client.invalidateQueries()}>
          <RefreshCw size={16} />
        </Button>
        {editor && <Button variant="primary" className="ml-auto" disabled={!active.length} onClick={() => setAdding(true)}><Plus size={16} />记一笔</Button>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error.message}</p>}
      <BentoGrid>
        <BentoCard title="本月流水" span={7}>
          <div className="mb-3 flex flex-wrap gap-5 rounded-xl bg-[var(--slot)] p-3 text-sm">
            <span>收入 <MoneyText value={tx?.income_cents} /></span>
            <span>支出 <MoneyText value={tx?.expense_cents} /></span>
          </div>
          {ledger.isFetching && <span role="status">正在加载…</span>}
          {tx && !tx.items?.length && <p className="text-sm text-[var(--muted)]">本月还没有交易</p>}
          {tx?.items?.map(item => (
            <CleanRow key={item.id} title={item.remark || item.category_name || txTypeLabels[item.type]}
              sub={[item.occurred_on, item.account_name, item.to_account_name, txTypeLabels[item.type]].filter(Boolean).join(" · ")}>
              <MoneyText value={item.type === "expense" ? -item.amount_cents : item.amount_cents} signed={item.type !== "transfer"} />
            </CleanRow>
          ))}
          <Pager page={page} size={20} total={tx?.total} onChange={setPage} />
        </BentoCard>
        <BentoCard title="账户与预算" span={5}>
          {accounts.data && !active.length && <p className="text-sm text-[var(--muted)]">请联系账本所有者添加账户。</p>}
          {active.map(account => <CleanRow key={account.id} title={account.name}><MoneyText value={account.balance_cents} /></CleanRow>)}
          <CleanRow title="净资产"><MoneyText value={accounts.data?.net_worth?.net_assets_cents} /></CleanRow>
          <CleanRow title="本月预算剩余">
            {monthly?.status === "unset" ? <Badge>未设置</Badge> : <MoneyText value={monthly?.remaining_cents} />}
          </CleanRow>
        </BentoCard>
      </BentoGrid>
      {adding && editor && active.length > 0 && (
        <MemberEntry accounts={active} close={() => setAdding(false)} saved={date => {
          setAdding(false)
          changeMonth(date.slice(0, 7))
          notify("已保存")
          void invalidateDomainQueries("transactions")
        }} />
      )}
    </>
  )
}
