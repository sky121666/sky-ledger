import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { ChevronLeft, ChevronRight, RefreshCw, SlidersHorizontal } from "lucide-react"
import { useApiQuery } from "@/core"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, EmptyState, Select, buttonVariants } from "@/components/ui"
import { useSyncStatus } from "@/platform/syncQueue"
import type { Account, AccountsResponse } from "@/types/api"
import { CardSettingsDialog } from "./CardSettingsDialog"
import { StatementSummary, type RepaymentProps } from "./StatementSummary"
import { StatementItems } from "./StatementItems"
import { previousDay, useStatement, type CardSettings } from "./api"

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <EmptyState kind="failed" title="暂时无法读取账单" description={message}
    action={<Button onClick={retry}>重新加载</Button>} />
}

export function CardsPage({ RepaymentEditor }: RepaymentProps) {
  const [params, setParams] = useSearchParams()
  const accounts = useApiQuery<AccountsResponse>("accounts")
  const active = accounts.data?.items.filter((a) => !a.is_archived) ?? []
  const cards = active.filter((a) => a.type === "credit")
  const selected = params.get("account")
  const account = selected == null ? cards[0] : cards.find((a) => String(a.id) === selected)
  const source = active.find((a) => a.type === "bank") ?? active.find((a) => !["credit", "loan"].includes(a.type))
  function select(id: string) {
    const next = new URLSearchParams(params)
    next.set("account", id)
    setParams(next, { replace: true })
  }
  return (
    <>
      <PageTopBar title="信用卡账单">
        {!!cards.length && (
          <Select ariaLabel="选择信用卡" className="w-48 max-w-[75vw] [&>span]:truncate"
            options={cards.map((a) => ({ value: String(a.id), label: a.name }))}
            value={account ? String(account.id) : ""} onValueChange={select} placeholder="选择信用卡" />
        )}
      </PageTopBar>
      {accounts.isError ? <LoadError message={accounts.error.message} retry={() => void accounts.refetch()} />
        : accounts.isPending ? <BentoSkeleton compact />
        : !cards.length ? (
          <EmptyState title="还没有可用的信用卡" description="在账户中新增信用账户，填写初始欠款和信用额度后，即可设置账单。"
            action={<Link className={buttonVariants({ variant: "primary" })} to="/accounts">前往账户</Link>} />
        ) : !account ? (
          <EmptyState kind="no-results" title="指定账户不是可用的信用卡" description="请从上方选择一张未归档的信用卡。"
            action={<Button onClick={() => select(String(cards[0].id))}>查看{cards[0].name}</Button>} />
        ) : (
          <CardView key={account.id} account={account} source={source} refreshAccounts={() => void accounts.refetch()}
            RepaymentEditor={RepaymentEditor} />
        )}
    </>
  )
}

function CardView({ account, source, refreshAccounts, RepaymentEditor }: RepaymentProps & {
  account: Account
  source?: Account
  refreshAccounts: () => void
}) {
  const [history, setHistory] = useState<string[]>([])
  const [editing, setEditing] = useState<CardSettings>()
  const sync = useSyncStatus()
  const pending = sync.items.some((i) => [i.payload, i.meta?.prev_tx, i.server_transaction].some((tx) =>
    tx?.account_id === account.id || tx?.to_account_id === account.id))
  const historical = history.length > 0
  const query = useStatement(account.id, history.at(-1) ?? "")
  const bill = query.data
  const unsafe = !!bill && [account.balance_cents, bill.debt_cents, bill.remaining_cents,
    ...Object.values(bill.settings)].some((value) => value != null && !Number.isSafeInteger(value))
  function refresh() {
    refreshAccounts()
    void query.refetch()
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" disabled={!bill || query.isFetching}
            onClick={() => bill && setHistory([...history, previousDay(bill.statement_on)])}>
            <ChevronLeft size={15} />上期
          </Button>
          {historical && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setHistory(history.slice(0, -1))}>
                下期<ChevronRight size={15} />
              </Button>
              <Button size="sm" variant="soft" onClick={() => setHistory([])}>回到本期</Button>
            </>
          )}
          {bill && <span className="text-[13px] text-[var(--muted)]">{bill.statement_start} 至 {bill.statement_on}</span>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="icon" size="icon" aria-label="刷新账单" onClick={refresh} loading={query.isFetching}>
            <RefreshCw size={16} />
          </Button>
          {!historical && bill && (
            <Button disabled={unsafe || sync.offline || query.isFetching || query.isError} onClick={() => setEditing(bill.settings)}>
              <SlidersHorizontal size={15} />账单设置
            </Button>
          )}
        </div>
      </div>
      {(sync.offline || pending) && (
        <p role="status" className="mt-3 text-sm text-[var(--warn)]">
          {pending ? "本卡有未同步变动，账单仅含已同步流水。请先核对同步状态，避免重复还款。" : "当前离线，请联网刷新后再还款。"}
        </p>
      )}
      {unsafe && <p role="alert" className="mt-3 text-sm text-[var(--warn)]">金额或版本超出安全范围，请先核对原始账本。当前无法修改设置或预填还款。</p>}
      {query.isError ? <LoadError message={query.error.message} retry={refresh} /> : !bill ? <BentoSkeleton compact /> : (
        <BentoGrid>
          <StatementSummary bill={bill} account={account} source={source} historical={historical} RepaymentEditor={RepaymentEditor}
            blocked={unsafe || sync.offline || pending || query.isFetching} />
          <StatementItems key={bill.as_of} bill={bill} />
        </BentoGrid>
      )}
      {editing && (
        <CardSettingsDialog accountId={account.id} initial={editing} close={() => setEditing(undefined)} />
      )}
    </>
  )
}
