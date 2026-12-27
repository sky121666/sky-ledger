import type { CategoryRank } from "@/types/api"
import { resolveIconColor } from "./EntityIcon"

export function categoryTint(row: CategoryRank | null) {
  if (!row || row.name === "其他") return "var(--tone-neutral)"
  return resolveIconColor(row.icon, undefined, row.category_color)
}

export function monoOpacity(index: number) {
  return Math.max(0.28, 0.92 - index * 0.14)
}

export function donutData(rows: CategoryRank[]) {
  const data: { name: string; value: number; index: number | null }[] = []
  let total = 0, other = 0
  rows.forEach(({ name, amount_cents: value }, index) => {
    total += value
    if (value <= 0) return
    if (data.length < 6) data.push({ name, value, index })
    else other += value
  })
  if (other) data.push({ name: "其他", value: other, index: null })
  return { data, total }
}
