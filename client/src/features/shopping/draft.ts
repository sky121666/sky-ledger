import { cents, decimal, makeIdempotencyKey, today } from "@/core"
import type { Category } from "@/types/api"
import type { Receipt, Scan } from "./api"

export function line(category = 0) {
  return {
    key: makeIdempotencyKey(), name: "", quantity: "1", unit: "件", amount: "", category,
    stock: false, item: 0, expires: "",
  }
}
export type Line = ReturnType<typeof line>

export function blankDraft() {
  return { key: makeIdempotencyKey(), merchant: "", date: today(), paid: "", discount: "", image: "", lines: [line()] }
}
export type Draft = ReturnType<typeof blankDraft>

export function fromScan(scan: Scan, categories: Category[]): Draft {
  return {
    key: makeIdempotencyKey(), merchant: scan.merchant, date: scan.occurred_on, image: scan.image_sha256,
    paid: scan.amount_cents == null ? "" : decimal(scan.amount_cents), discount: decimal(scan.discount_cents),
    lines: scan.items.map((row) => ({
      ...line(categories.find((cat) => cat.name === row.category_name)?.id),
      name: row.name, quantity: String(row.quantity), unit: row.unit,
      amount: row.amount_cents == null ? "" : decimal(row.amount_cents),
    })),
  }
}

function parseAmount(raw: string) {
  try {
    const n = cents(raw)
    return n >= 0 ? n : null
  } catch {
    return null
  }
}

// Match the server's largest-remainder rule without floating point money.
export function allocate(items: Receipt["items"], total: number, paid: number) {
  const sums = new Map<number, number>()
  for (const v of items) sums.set(v.category_id, (sums.get(v.category_id) ?? 0) + v.amount_cents)
  let left = paid
  const parts = Array.from(sums, ([id, gross]) => {
    const numerator = BigInt(gross) * BigInt(paid)
    const amount = Number(numerator / BigInt(total))
    left -= amount
    return { id, amount, remainder: numerator % BigInt(total) }
  })
  const order = [...parts].sort((a, b) => Number(b.remainder - a.remainder))
  for (let i = 0; i < left; i++) order[i].amount++
  return parts.filter((part) => part.amount > 0)
}

export function review(d: Draft, account: number, categories: Category[]) {
  const prices = d.lines.map((l) => parseAmount(l.amount))
  const sum = prices.reduce<number>((n, p) => n + (p ?? 0), 0)
  const total = prices.includes(null) || !Number.isSafeInteger(sum) ? null : sum
  const paid = parseAmount(d.paid)
  const discount = parseAmount(d.discount.trim() || "0")
  const expected = total !== null && discount !== null ? total - discount : null
  const difference = expected !== null && paid !== null ? expected - paid : null
  const stocked = d.lines.filter((l) => l.stock).length
  const bad = d.lines.findIndex((l, i) => !l.name.trim() || !/^\d+(\.\d{1,3})?$/.test(l.quantity) ||
    Number(l.quantity) <= 0 || Number(l.quantity) > 1e6 || prices[i] === null ||
    !categories.some((c) => c.id === l.category))
  let reason = ""
  if (bad !== -1) reason = `请核对第 ${bad + 1} 行的商品名、数量、行金额和支出分类`
  else if (!account || !d.date) reason = "请选择付款账户和购物日期"
  else if (expected === null || expected <= 0) reason = "请核对商品合计和整单优惠，优惠后须大于零"
  else if (!paid) reason = "请填写小票实付金额"
  else if (difference) reason = "商品合计减优惠与实付不符"
  let receipt: Receipt | undefined
  if (!reason && paid && discount !== null) {
    receipt = {
      account_id: account, merchant: d.merchant.trim(), occurred_on: d.date, image_sha256: d.image,
      amount_cents: paid, discount_cents: discount,
      items: d.lines.map((l, i) => ({
        name: l.name.trim(), unit: l.unit.trim(), quantity: Number(l.quantity), amount_cents: prices[i]!,
        category_id: l.category, stock: l.stock, item_id: l.stock ? l.item : 0, expires_on: l.stock ? l.expires : "",
      })),
    }
  }
  const allocations = receipt && total ? allocate(receipt.items, total, receipt.amount_cents) : []
  return { total, expected, difference, stocked, reason, receipt, allocations }
}
