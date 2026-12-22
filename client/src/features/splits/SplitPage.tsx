import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { ArrowLeftRight } from "lucide-react"
import { BentoCard, MoneyText, PageTopBar } from "@/components/bento"
import { Button } from "@/components/ui"
import { types, useApp } from "@/core"
import { useSplitCategories, useSplitDetail } from "./api"
import { SplitEditor } from "./SplitEditor"
import { TransactionPicker } from "./TransactionPicker"

type Choose = (id?: number) => void

function SwitchButton({ choose }: { choose: Choose }) {
  return <Button variant="ghost" onClick={() => choose()}><ArrowLeftRight size={15} />换一笔交易</Button>
}

function Selected({ id, choose }: { id: number; choose: Choose }) {
  const detail = useSplitDetail(id)
  const categories = useSplitCategories()
  const hidden = useApp().prefs.hide_amounts
  const [reveal, setReveal] = useState(false)
  const error = detail.error || categories.error
  if (!detail.data || !categories.data) {
    return error ? (
      <BentoCard>
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {error.message}
          <Button onClick={() => { void detail.refetch(); void categories.refetch() }}>重试</Button>
        </div>
        <SwitchButton choose={choose} />
      </BentoCard>
    ) : <p role="status">正在读取交易…</p>
  }
  const tx = detail.data.transaction
  if (tx.id !== id || tx.type === "transfer" || tx.refund_of_id || tx.amount_cents < 2 || !Number.isSafeInteger(tx.amount_cents)) {
    return (
      <BentoCard>
        {tx.id === id && tx.refund_of_id ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            退款和报销会跟随原支出分配。
            <Button onClick={() => choose(tx.refund_of_id!)}>查看原支出</Button>
          </div>
        ) : <p role="alert">无法拆分这笔交易。请选择金额至少为 0.02 元且在安全范围内的普通收支。</p>}
        <SwitchButton choose={choose} />
      </BentoCard>
    )
  }
  const choices = categories.data.items.filter((c) => c.type === tx.type)
  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <BentoCard className="col-span-1" title={`原${types[tx.type]} · #${tx.id}`}>
        <MoneyText value={tx.amount_cents} big className="break-all" />
        <p className="mt-3 mb-1 text-[15px] font-medium break-words">{tx.remark || tx.category_name || "未分类"}</p>
        <div className="grid gap-2 text-[13px] leading-relaxed break-words text-[var(--muted)]">
          <span>{tx.occurred_on} · {tx.account_name} · {tx.category_name || "未分类"}</span>
          {tx.exclude_from_stats && <span>这笔交易不计入统计和预算。</span>}
          {!!tx.refunded_cents && (
            <span className="rounded-xl bg-[var(--slot)] p-3">
              已退款或报销 <MoneyText value={tx.refunded_cents} />。请分配原支出全额，计入统计的退款会按各分类剩余金额比例冲减。
            </span>
          )}
          <span>只改变分类统计和预算，账户余额和总收支保持不变。</span>
        </div>
      </BentoCard>
      {hidden && !reveal ? (
        <BentoCard className="col-span-1" title="已隐藏拆分金额">
          <Button variant="soft" onClick={() => setReveal(true)}>显示本次编辑金额</Button>
          <SwitchButton choose={choose} />
        </BentoCard>
      ) : (
        <SplitEditor detail={detail.data} categories={choices} choose={choose}
          refresh={async () => (await detail.refetch({ throwOnError: true })).data!} />
      )}
    </div>
  )
}

export function SplitPage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get("tx")
  const id = raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0
  const choose: Choose = (next) => {
    const query = new URLSearchParams(params)
    if (next) query.set("tx", String(next))
    else query.delete("tx")
    setParams(query)
  }
  return (
    <div className="mx-auto max-w-[960px]">
      <PageTopBar title="一笔多分类" />
      {raw !== null && !id && <p role="alert" className="text-sm">交易编号无效，请重新选择。</p>}
      {id ? <Selected key={id} id={id} choose={choose} /> : <TransactionPicker choose={choose} />}
    </div>
  )
}
