import { useEffect, useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { RefreshCw } from "lucide-react"
import { BentoSkeleton, MoneyText, PageTopBar } from "@/components/bento"
import { Button, EmptyState, SegmentedControl, Select } from "@/components/ui"
import type { AccountsResponse } from "@/types/api"
import { accountOptions, isAsset, useAssets, type AssetBook, type Rates } from "./api"
import { RatePanel } from "./RatePanel"
import { FxPanel } from "./FxPanel"
import { Portfolio } from "./Portfolio"
import { hint } from "./AssetFields"

const views = { fx: "外币记账", rates: "汇率管理", portfolio: "投资组合" }

export function AssetPage() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const [view, setView] = useState<keyof typeof views>("fx")
  const [choice, setChoice] = useState<number>()
  const accounts = useAssets<AccountsResponse>("accounts?include_archived=false")
  const rates = useAssets<Rates>("assets/rates")
  const items = (accounts.data?.items ?? []).filter((a) => !a.is_archived)
  const requested = params.get("account")
  const first = items[0]?.id
  const [initial, setInitial] = useState(first)
  useEffect(() => {
    if (!initial && first) setInitial(first)
  }, [first, initial])
  const account = items.find((a) => String(a.id) === (requested ?? String(initial ?? first)))
  const book = useAssets<AssetBook>(account ? "assets?account_id=" + account.id : "")
  const cash = items.filter((a) => a.id !== account?.id && isAsset(a))
  const queries = [accounts, rates, ...(account ? [book] : [])]
  const refresh = () => queries.forEach((q) => void q.refetch())
  const failure = queries.find((q) => q.isError)
  function content() {
    if (failure) return <EmptyState kind="failed" title="资产记录加载失败" description={failure.error?.message} action={<Button onClick={refresh}>重新加载</Button>} />
    if (!accounts.data || !rates.data) return <BentoSkeleton />
    if (view === "rates") return <RatePanel rates={rates.data} select={(r) => { setChoice(r.id); setView("fx") }} />
    if (!items.length) return <EmptyState title="需要一个账户" action={<Link to="/accounts">去添加账户</Link>} />
    if (!account) return <EmptyState title="该账户不存在或已归档" description="请选择可用账户。" />
    if (!book.data || book.data.account_id !== account.id) return <BentoSkeleton />
    const context = { account, book: book.data, cash }
    return view === "fx" ? (
      <FxPanel key={account.id} {...context} rates={rates.data} rateId={choice} manage={() => setView("rates")} />
    ) : <Portfolio key={account.id} {...context} />
  }
  return (
    <>
      <PageTopBar title="多币种与持仓">
        <SegmentedControl items={views} value={view} onChange={setView} />
      </PageTopBar>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {!!items.length && view !== "rates" && (
          <div className="w-full max-w-[19rem] min-w-0">
            <Select ariaLabel="记账账户" options={accountOptions(items)} value={String(account?.id ?? "")}
              onValueChange={(id) => {
                if (id) setParams({ account: id }, { replace: true, state: location.state })
              }} />
          </div>
        )}
        {account && view !== "rates" && (
          <Link className={hint} to={"/accounts?account_id=" + account.id}>账户余额 <MoneyText value={account.balance_cents} /></Link>
        )}
        <Button className="ml-auto" variant="icon" size="icon" aria-label="刷新资产" onClick={refresh} disabled={queries.some((q) => q.isFetching)}>
          <RefreshCw size={16} />
        </Button>
      </div>
      {content()}
    </>
  )
}
