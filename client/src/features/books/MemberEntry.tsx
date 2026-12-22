import { useState } from "react"
import { Button, DatePicker, Field, Input, ResponsiveModal, SegmentedControl, Select } from "@/components/ui"
import { evalMoneyCents, makeIdempotencyKey, todayISO, txTypeLabels, useApiQuery } from "@/core"
import { api } from "@/platform/bridge"
import type { Account, Category, ListResponse, OutboxPayload, Transaction, TxType } from "@/types/api"
import { useAction } from "./api"

function options(rows: { name: string; id: number }[]) {
  return rows.map(({ name, id }) => ({ label: name, value: String(id) }))
}

export function MemberEntry({ accounts, close, saved }: {
  accounts: Account[]
  close: () => void
  saved: (date: string) => void
}) {
  const [type, setType] = useState<TxType>("expense")
  const [from, setFrom] = useState(() => String(accounts[0].id))
  const [to, setTo] = useState("")
  const [category, setCategory] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(todayISO)
  const [remark, setRemark] = useState("")
  const [key] = useState(makeIdempotencyKey)
  const [uncertain, setUncertain] = useState<OutboxPayload>()
  const categories = useApiQuery<ListResponse<Category>>(type === "transfer" ? "" : `categories?type=${type}`)
  const { busy, run, error } = useAction()

  async function submit() {
    const cents = evalMoneyCents(amount)
    if (cents <= 0) throw Error("金额必须大于零")
    if (!accounts.some(a => a.id === Number(from))) throw Error("请选择账户")
    if (type === "transfer" && (to === from || !accounts.some(a => a.id === Number(to)))) throw Error("请选择不同的转入账户")
    const body = uncertain ?? {
      type, amount_cents: cents, occurred_on: date, remark: remark.trim(), account_id: Number(from),
      to_account_id: type === "transfer" ? Number(to) : null,
      category_id: type === "transfer" || !category ? null : Number(category), tags: [], exclude_from_stats: false,
    }
    let result: Transaction
    try {
      result = await api("transactions", "POST", body, key)
    } catch (e) {
      if (!(e instanceof TypeError)) throw e
      setUncertain(body)
      throw Error("网络中断，尚未确认是否入账。请联网后用原内容重试，或关闭后核对流水。")
    }
    saved(result.occurred_on || date)
  }

  return (
    <ResponsiveModal title="记一笔" onClose={() => { if (!busy) close() }} className="w-[min(94vw,480px)]">
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void run(submit) }}>
        <div className="grid gap-3" inert={busy || !!uncertain}>
          <SegmentedControl items={txTypeLabels} value={type} onChange={next => { setType(next); setCategory("") }} />
          <Field label="金额（元）">
            <Input required inputMode="decimal" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} />
          </Field>
          <Field label={type === "transfer" ? "转出账户" : "账户"}>
            <Select value={from} options={options(accounts)} ariaLabel="账户" onValueChange={v => { setFrom(v); if (v === to) setTo("") }} />
          </Field>
          {type === "transfer" ? (
            <Field label="转入账户">
              <Select value={to} options={options(accounts.filter(a => a.id !== Number(from)))} ariaLabel="转入账户" onValueChange={setTo} />
            </Field>
          ) : (
            <Field label="分类" error={categories.error?.message}>
              <Select value={category || "none"} options={[{ value: "none", label: "未分类" }, ...options(categories.data?.items ?? [])]}
                ariaLabel="分类" onValueChange={v => setCategory(v === "none" ? "" : v)} disabled={categories.isFetching} />
            </Field>
          )}
          <Field label="日期"><DatePicker value={date} onChange={setDate} ariaLabel="日期" /></Field>
          <Field label="备注"><Input value={remark} maxLength={200} onChange={e => setRemark(e.target.value)} /></Field>
        </div>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        <Button type="submit" variant="primary" loading={busy}>{uncertain ? "按原内容重试" : "保存"}</Button>
      </form>
    </ResponsiveModal>
  )
}
