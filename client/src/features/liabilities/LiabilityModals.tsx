import { useEffect, useState, type FormEvent } from "react"
import { ChevronDown } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button, DatePicker, Field, Input, ResponsiveModal, Select, useConfirm } from "@/components/ui"
import { decimal, save, todayISO, useApiList } from "@/core"
import type { Account } from "@/types/api"
import { amount, currentDueCents, endpoint, type Tab, type Entry } from "./api"

export type LiabilitySeed = {
  name?: string
  counterparty?: string
  direction?: "lent" | "borrowed"
  total_cents?: number
  principal_cents?: number
  installment_cents?: number
  total_periods?: number
  note?: string
}

export function LiabilityModals({ tab, row, pay, close, seed }: {
  tab: Tab; row?: Entry; pay: boolean; close: () => void; seed?: LiabilitySeed
}) {
  const plans = tab === "plans"
  const plan = row && "name" in row ? row : undefined
  const loan = row && "direction" in row ? row : undefined
  const action = loan?.direction === "lent" ? "收款" : "还款"
  const accounts = useApiList<Account>("accounts").filter(
    (a) => !pay || !(a.type === "credit" || a.type === "loan") || a.id !== plan?.account_id,
  )
  const [account, setAccount] = useState(() =>
    pay ? (accounts[0] ? String(accounts[0].id) : "") : String(plan?.account_id ?? ""),
  )
  useEffect(() => {
    if (pay && !account && accounts[0]) setAccount(String(accounts[0].id))
  }, [pay, account, accounts])
  const [direction, setDirection] = useState<string>(loan?.direction ?? seed?.direction ?? "lent")
  const [date, setDate] = useState(pay || (plans && !plan && seed) ? todayISO() : (plan?.next_due_date ?? loan?.due_date ?? ""))
  const [moreOpen, setMoreOpen] = useState(Boolean(row && !pay && (row.note || loan?.due_date || plan?.account_id)))
  const [note, setNote] = useState(pay ? "" : row?.note ?? seed?.note ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const ask = useConfirm()
  const target = endpoint(tab, row, pay)
  const accountOptions = !pay && plans
    ? [{ value: "", label: "不关联账户" }, ...accounts.map((a) => ({ value: String(a.id), label: a.name }))]
    : accounts.map((a) => ({ value: String(a.id), label: a.name }))

  async function remove() {
    if (await ask({ title: plans ? "删除分期计划？" : "删除借贷记录？", destructive: true, confirmLabel: "删除" }))
      await save(target, undefined, "DELETE", close)
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (key: string) => String(data.get(key) ?? "").trim()
    try {
      if ((pay || plans) && !date) throw Error("请选择日期")
      if (pay && !account) throw Error("请选择收付账户")
      const value = amount(field("amount"))
      if (pay && row && value > row.remaining_cents) throw Error("金额超出剩余余额")
      const note = field("note")
      const body = pay
        ? {
            amount_cents: value,
            [plans ? "from_account_id" : "account_id"]: Number(account),
            occurred_on: date,
            remark: note,
          }
        : plans
          ? {
              name: field("name"),
              account_id: account ? Number(account) : null,
              total_cents: value,
              installment_cents: amount(field("installment")),
              total_periods: Number(field("periods")),
              due_day: Number(field("day") || date.slice(-2)),
              next_due_date: date,
              note,
            }
          : { counterparty: field("name"), direction, principal_cents: value, due_date: date, note }
      setError("")
      setBusy(true)
      if (!(await save(target, body, row && !pay ? "PUT" : "POST", close))) setBusy(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const due = pay && plan ? currentDueCents(plan) : undefined
  const initial = pay ? (due ?? loan?.remaining_cents) : (plan?.total_cents ?? loan?.principal_cents)

  const principal = initial ?? seed?.total_cents ?? seed?.principal_cents
  const installment = plan?.installment_cents ?? seed?.installment_cents
  const accountField = (
    <Field label={pay ? "收付账户" : "关联账户"}>
      <Select value={account} onValueChange={setAccount} options={accountOptions} />
    </Field>
  )
  const dateField = (
    <Field label={pay ? "业务日期" : plans ? "下次还款" : "到期日"}>
      <DatePicker allowClear={!pay && !plans} value={date} onChange={setDate} />
    </Field>
  )
  const accountName = accountOptions.find((option) => option.value === account)?.label ?? "已关联账户"
  const summary = [
    !pay && (plans ? accountName + " · 还款日" : date ? "到期 " + date : "到期日"),
    note.trim() ? "含备注" : "备注",
  ].filter(Boolean).join(" · ")
  return (
    <ResponsiveModal title={pay ? "登记" + action : plans ? "分期计划" : "借贷记录"} onClose={close}>
      <form className="grid gap-3" onSubmit={submit}>
        {!pay && (
          <Field label={plans ? "计划名称" : "对方姓名"}>
            <Input required name="name" defaultValue={plan?.name ?? loan?.counterparty ?? seed?.name ?? seed?.counterparty} />
          </Field>
        )}
        {!pay && !plans && (
          <Field label="方向">
            <Select
              value={direction}
              onValueChange={setDirection}
              options={[
                { value: "lent", label: "借出" },
                { value: "borrowed", label: "借入" },
              ]}
            />
          </Field>
        )}
        <Field label={pay ? action + "金额" : plans ? "总额" : "本金"}>
          <Input required name="amount" inputMode="decimal" defaultValue={principal != null ? decimal(principal) : ""} />
        </Field>
        {due != null && plan && (
          <p className="m-0 text-[12px] text-[var(--muted)]">
            本期应还 <MoneyText value={due} />。未还满时到期日不变。
            {due < plan.remaining_cents && "超出部分抵扣后续分期。"}
          </p>
        )}
        {plans && !pay && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="总期数">
              <Input required type="number" name="periods" min={1} defaultValue={plan?.total_periods ?? seed?.total_periods} />
            </Field>
            <Field label="每期金额">
              <Input required name="installment" inputMode="decimal" defaultValue={installment != null ? decimal(installment) : ""} />
            </Field>
          </div>
        )}
        {pay && accountField}
        {(pay || plans) && dateField}
        <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}
          className="flex min-h-10 cursor-pointer items-center justify-between rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">
          <span className="shrink-0">{moreOpen ? "收起选填项" : "更多选填"}</span>
          <span className="ml-2 flex min-w-0 items-center gap-1">
            <span className="truncate">{summary}</span>
            <ChevronDown size={15} className={`shrink-0 transition-transform motion-reduce:transition-none ${moreOpen ? "rotate-180" : ""}`} />
          </span>
        </button>
        <div className="collapse-grid motion-reduce:transition-none" data-open={moreOpen} inert={!moreOpen}>
          <div className="collapse-grid-inner">
            <div className="grid gap-3 pt-1">
              {!pay && !plans && dateField}
              {!pay && plans && (
                <>
                  {accountField}
                  <Field label="每月还款日">
                    <Input type="number" name="day" min={1} max={31} defaultValue={plan?.due_day}
                      onInvalid={() => setMoreOpen(true)} placeholder={date.slice(-2) || "随下次还款日"} />
                  </Field>
                </>
              )}
              <Field label="备注">
                <Input name="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
              </Field>
            </div>
          </div>
        </div>
        {error && (
          <p role="alert" className="m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
            {error}
          </p>
        )}
        <div className="mt-1 flex items-center justify-between gap-2 pt-1">
          <div>
            {row && !pay && (
              <Button disabled={busy} variant="danger" size="sm" onClick={remove}>
                删除
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="soft" onClick={close}>
              取消
            </Button>
            <Button loading={busy} variant="primary" type="submit">
              {pay ? action : "保存"}
            </Button>
          </div>
        </div>
      </form>
    </ResponsiveModal>
  )
}
