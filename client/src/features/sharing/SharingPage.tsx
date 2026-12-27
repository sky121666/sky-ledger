import { useApp } from "@/core"
import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { ArrowLeft, RefreshCw } from "lucide-react"
import { BentoSkeleton, MoneyText, PageTopBar } from "@/components/bento"
import { Button, Card, CardTitle } from "@/components/ui"
import { sharePath, useShareWrite, useSharingQuery, type Detail } from "./api"
import { ShareEditor } from "./ShareEditor"
import { ShareProgress } from "./ShareProgress"
import { SharingLists } from "./SharingLists"

function Workspace({ detail, refresh }: { detail: Detail; refresh: () => void }) {
  const { transaction: tx, plan } = detail
  const hidden = useApp().prefs.hide_amounts
  const portions = plan ? [
    ["本人承担", detail.self_cents, 1], ["已收", plan.received_cents, 0.6], ["待收", plan.remaining_cents, 0.25],
  ] as const : []
  const writer = useShareWrite(tx)
  const [editing, setEditing] = useState(false)
  const toggle = (open: boolean) => { setEditing(open); writer.clear() }
  const exact = [tx.amount_cents, detail.basis_cents, detail.self_cents].every(Number.isSafeInteger)
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
    <Card className="min-w-0 gap-3 text-sm break-all max-md:gap-2">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>{tx.remark || tx.category_name || "未分类"}</CardTitle>
        <Button disabled={writer.busy} className="shrink-0" variant="ghost" size="sm" onClick={refresh}><RefreshCw size={14} />刷新</Button>
      </div>
      <div className="break-all text-xs text-[var(--muted)]">{tx.occurred_on} · {tx.account_name}{tx.exclude_from_stats && " · 不计统计"}</div>
      <dl className="grid gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3">
        <div className="flex flex-wrap justify-between gap-2">
          <dt>原支出</dt><dd><MoneyText value={tx.amount_cents} /></dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-[var(--muted)]">
          <dt>其他退款及报销</dt><dd>− <MoneyText value={detail.other_refunded_cents} /></dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2 pt-1 font-semibold text-[var(--accent-ink)]">
          <dt>可分摊金额</dt><dd>= <MoneyText value={detail.basis_cents} /></dd>
        </div>
      </dl>
      {plan && <div className="flex flex-wrap justify-between gap-2">本人承担 <MoneyText value={detail.self_cents} /></div>}
      {plan && <>
        <div aria-hidden className="flex h-2 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
          {!hidden && exact && portions.map(([label, amount, opacity]) =>
            <span key={label} className="bg-[var(--accent)]" style={{ flex: amount, opacity }} />)}
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
          {portions.map(([label, , opacity]) => <span key={label} className="flex items-center gap-1">
            <span aria-hidden className="size-2 rounded-full bg-[var(--accent)]" style={{ opacity }} />{label}
          </span>)}
        </div>
      </>}
    </Card>
    {!exact ? <Card role="alert">金额超出安全显示范围，无法操作。</Card>
      : !detail.basis_cents ? <Card>原支出已全部退回，没有可分摊金额。</Card>
        : !plan || editing ? <ShareEditor detail={detail} writer={writer} close={() => toggle(false)} />
          : <ShareProgress plan={plan} writer={writer} excluded={!!tx.exclude_from_stats} edit={() => toggle(true)} refresh={refresh} />}
  </div>
}

export function SharingPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get("tx")
  const id = Number(raw)
  const valid = /^[1-9]\d*$/.test(raw ?? "") && Number.isSafeInteger(id)
  const query = useSharingQuery<Detail>(valid ? sharePath(id) : "")
  const data = query.data
  return <>
    <PageTopBar title="报销与 AA 分摊">
      {raw !== null && <Button variant="soft" onClick={() => setParams({})}><ArrowLeft size={15} />返回支出列表</Button>}
    </PageTopBar>
    {raw === null && (
      <p className="mb-3 text-xs leading-relaxed text-[var(--muted)]">
        用于消费关联的垫付与多人分账；纯借钱/还钱请前往{" "}
        <Link to="/liabilities?tab=lendings" className="font-medium text-[var(--accent-ink)] underline-offset-2 hover:underline">
          分期借贷 → 往来借条
        </Link>
      </p>
    )}
    {raw === null ? <SharingLists />
      : !valid ? <Card role="alert">支出编号无效，请返回列表选择支出。</Card>
        : query.isError ? <Card className="items-start gap-2" role="alert">{query.error.message}
          <Button onClick={() => query.refetch()}>重新加载</Button></Card>
          : !data ? <BentoSkeleton compact />
            : data.transaction.id !== id || data.transaction.type !== "expense" ? <Card role="alert">请选择一笔普通支出</Card>
              : <Workspace key={`${id}:${data.transaction.updated_at}:${data.transaction.refunded_cents}`}
                detail={data} refresh={() => query.refetch()} />}
  </>
}
