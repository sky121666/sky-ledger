import { cents, decimal } from "@/lib/utils"
import type { Detail, SplitItem } from "./api"

export type Part = { category: string; amount: string }

export function newParts({ transaction, items }: Detail): Part[] {
  return items.length
    ? items.map((item) => ({ category: String(item.category_id), amount: decimal(item.amount_cents) }))
    : [{ category: transaction.category_id ? String(transaction.category_id) : "", amount: "" }, { category: "", amount: "" }]
}

export function divide(parts: Part[], total: number): Part[] {
  const base = Math.floor(total / parts.length)
  return parts.map((p, i) => ({ ...p, amount: decimal(base + Number(i < total % parts.length)) }))
}

export function checkParts(parts: Part[], total: number) {
  const items: SplitItem[] = []
  const taken = new Set<number>()
  let sum = 0
  let issue = ""
  let empty = -1
  try {
    for (const [index, part] of parts.entries()) {
      const amount = part.amount.trim() ? cents(part.amount) : 0
      if (part.amount.trim() && amount <= 0) throw Error("每项金额都要大于零")
      if (!amount) empty = index
      sum += amount
      if (!Number.isSafeInteger(sum)) throw Error("金额超出安全范围")
      const category = Number(part.category)
      if (!category || !Number.isSafeInteger(category)) issue = "请为每项选择分类"
      else if (taken.has(category)) issue = "每个分类只能选一次"
      taken.add(category)
      items.push({ category_id: category, amount_cents: amount })
    }
  } catch (error) {
    return { issue: (error as Error).message, items: [], remaining: null, empty: -1 }
  }
  const remaining = total - sum
  const ready = !issue && empty < 0 && !remaining && parts.length >= 2 && parts.length <= 100
  return { issue, items: ready ? items : [], remaining, empty }
}
