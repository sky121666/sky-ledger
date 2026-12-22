import { useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, DatePicker, Field, Input, ResponsiveModal, Select } from "@/components/ui"
import { decimal, makeIdempotencyKey, today, useApp } from "@/core"
import type { AccountsResponse } from "@/types/api"
import { useSharingQuery, type Member, type Writer } from "./api"
import { readAmount } from "./ShareEditor"

export function ReceiveDialog({ member, excluded, writer, close, refresh }: {
  member: Member; excluded: boolean; writer: Writer; close: () => void; refresh: () => void
}) {
  const { prefs } = useApp()
  const accounts = useSharingQuery<AccountsResponse>("accounts")
  const available = accounts.data?.items.filter((account) => !account.is_archived) ?? []
  const [accountId, setAccountId] = useState("")
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState(() => prefs.hide_amounts ? "" : decimal(member.remaining_cents))
  const [review, setReview] = useState<{ key: string; account: string; id: number }>()
  const account = available.find((a) => String(a.id) === accountId) ?? (!accountId ? available[0] : undefined)
  const value = readAmount(amount)
  const valid = value > 0 && value <= member.remaining_cents
  async function post() {
    if (!review || !valid) return
    const data = { amount_cents: value, account_id: review.id, occurred_on: date, name: member.name }
    if (await writer.submit({ action: "receive", data, key: review.key })) close()
  }
  return <ResponsiveModal title={review ? "确认已到账" : "记录回款"} onClose={() => !writer.busy && close()}
    footer={<div className="grid gap-3">
      {writer.error && <div role="alert" className="text-sm text-[var(--danger)]">
        {writer.error} <Button size="sm" disabled={writer.busy} onClick={refresh}>刷新进度</Button>
      </div>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="soft" disabled={writer.busy} onClick={() => review ? setReview(undefined) : close()}>
          {review ? "返回修改" : "取消"}
        </Button>
        {review ? <Button variant="primary" loading={writer.busy} onClick={post}>确认到账并入账</Button>
          : <Button variant="primary" disabled={!valid || !account || accounts.isError} onClick={() => {
            if (account) setReview({ key: makeIdempotencyKey(), account: account.name, id: account.id })
          }}>核对回款</Button>}
      </div>
    </div>}>
    <div className="grid gap-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--slot)] p-3">
        <strong className="break-all">{member.name}</strong>
        <span>待收 <MoneyText value={member.remaining_cents} /></span>
      </div>
      {review ? <>
        <div className="break-words leading-relaxed">{date} · {review.account} 收到 <MoneyText value={value} />，入账后剩余 <MoneyText value={member.remaining_cents - value} />。</div>
        <div className="text-[var(--muted)]">请核对实际到账记录，已在流水登记的款项请勿重复入账。
          {excluded ? "本次回款与原支出一样不计入统计。" : "回款将冲减到账当期支出，不计入收入。"}</div>
      </> : <>
        <Field label="本次到账（元）" error={amount && !valid ? "请输入不超过待收金额的正数，最多两位小数" : undefined}>
          <Input inputMode="decimal" aria-label="本次到账（元）" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="收款账户">
          <Select ariaLabel="收款账户" value={account ? String(account.id) : ""} onValueChange={setAccountId}
            options={available.map((a) => ({ value: String(a.id), label: a.name }))} />
        </Field>
        {accounts.isError ? <div role="alert">{accounts.error.message} <Button onClick={() => accounts.refetch()}>重试</Button></div>
          : accounts.isSuccess && !available.length && <div role="alert">请先添加或启用收款账户</div>}
        <Field label="到账日期"><DatePicker ariaLabel="到账日期" value={date} onChange={setDate} /></Field>
      </>}
    </div>
  </ResponsiveModal>
}
