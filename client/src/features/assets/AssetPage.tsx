import { useEffect, useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { Plus, RefreshCw } from "lucide-react"
import { BentoSkeleton, MoneyText, PageTopBar } from "@/components/bento"
import { Button, EmptyState, Select, buttonVariants } from "@/components/ui"
import type { AccountsResponse } from "@/types/api"
import { accountOptions, isAsset, useAssets, type AssetBook, type TradeKind } from "./api"
import { Portfolio } from "./Portfolio"
import { PortfolioTradeModal } from "./PortfolioTradeModal"
import { hint } from "./AssetFields"

function useAssetAccount() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const accounts = useAssets<AccountsResponse>("accounts?include_archived=false")
  const items = (accounts.data?.items ?? []).filter((a) => !a.is_archived)
  const requested = params.get("account")
  const first = items.find((a) => a.type === "investment")?.id ?? items[0]?.id
  const [initial, setInitial] = useState(first)
  useEffect(() => {
    if (!initial && first) setInitial(first)
  }, [first, initial])
  const account = items.find((a) => String(a.id) === (requested ?? String(initial ?? first)))
  const book = useAssets<AssetBook>(account ? "assets?account_id=" + account.id : "")
  const cash = items.filter((a) => a.id !== account?.id && isAsset(a))
  const queries = [accounts, ...(account ? [book] : [])]
  const refresh = () => queries.forEach((q) => void q.refetch())
  const failure = queries.find((q) => q.isError)
  function loadingState() {
    if (failure) return <EmptyState kind="failed" title="资产记录加载失败" description={failure.error?.message} action={<Button onClick={refresh}>重新加载</Button>} />
    if (!accounts.data) return <BentoSkeleton compact />
    if (!items.length) return <EmptyState title="需要一个账户" action={<Link to="/accounts" className={buttonVariants({ variant: "primary", className: "no-underline" })}>去添加账户</Link>} />
    if (!account) return <EmptyState title="该账户不存在或已归档" description="请选择可用账户。" />
    if (!book.data || book.data.account_id !== account.id) return <BentoSkeleton compact />
    return null
  }
  const toolbar = (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      {!!items.length && (
        <div className="w-full max-w-[19rem] min-w-0">
          <Select ariaLabel="记账账户" options={accountOptions(items)} value={String(account?.id ?? "")}
            onValueChange={(id) => {
              if (id) setParams({ account: id }, { replace: true, state: location.state })
            }} />
        </div>
      )}
      {account && (
        <Link className={hint} to={"/accounts?account_id=" + account.id}>账户余额 <MoneyText value={account.balance_cents} /></Link>
      )}
      <Button className="ml-auto" variant="icon" size="icon" aria-label="刷新资产" onClick={refresh} disabled={queries.some((q) => q.isFetching)}>
        <RefreshCw size={16} />
      </Button>
    </div>
  )
  return { toolbar, status: loadingState(), account, book, cash, refresh }
}

export function PortfolioPage() {
  const { toolbar, status, account, book, cash, refresh } = useAssetAccount()
  const [trade, setTrade] = useState<{ kind: TradeKind; symbol: string } | null>(null)
  const accountId = account?.id
  useEffect(() => {
    setTrade(null)
  }, [accountId])
  const canTrade = Boolean(!status && account && book.data && isAsset(account))
  return <>
    <PageTopBar title="投资持仓">
      {canTrade && (
        <Button variant="primary" onClick={() => setTrade({ kind: "buy", symbol: "" })}>
          <Plus size={15} />记录交易
        </Button>
      )}
    </PageTopBar>
    {toolbar}
    {status ?? (account && book.data && (
      <Portfolio key={account.id} account={account} book={book.data} cash={cash}
        onTrade={(kind, symbol = "") => setTrade({ kind, symbol })} />
    ))}
    {trade && canTrade && account && book.data && (
      <PortfolioTradeModal
        key={`${account.id}:${trade.kind}:${trade.symbol}`}
        account={account} book={book.data} cash={cash}
        initialKind={trade.kind} initialSymbol={trade.symbol}
        onRefresh={refresh} onClose={() => setTrade(null)}
      />
    )}
  </>
}
