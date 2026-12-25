import { amount, type Entry } from "./api"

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

export function buildLiabilityPayload({
  formData,
  pay,
  plans,
  date,
  account,
  direction,
  row,
}: {
  formData: FormData
  pay: boolean
  plans: boolean
  date: string
  account: string
  direction: string
  row?: Entry
}) {
  const field = (key: string) => String(formData.get(key) ?? "").trim()
  if ((pay || plans) && !date) throw Error("请选择日期")
  if (pay && !account) throw Error("请选择收付账户")
  const value = amount(field("amount"))
  if (pay && row && value > row.remaining_cents) throw Error("金额超出剩余余额")
  const note = field("note")
  if (pay) {
    return {
      amount_cents: value,
      [plans ? "from_account_id" : "account_id"]: Number(account),
      occurred_on: date,
      remark: note,
    }
  }
  if (plans) {
    return {
      name: field("name"),
      account_id: account ? Number(account) : null,
      total_cents: value,
      installment_cents: amount(field("installment")),
      total_periods: Number(field("periods")),
      due_day: Number(field("day") || date.slice(-2)),
      next_due_date: date,
      note,
    }
  }
  return { counterparty: field("name"), direction, principal_cents: value, due_date: date, note }
}
