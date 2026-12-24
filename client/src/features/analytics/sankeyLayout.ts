import { categoryTint } from "@/components/bento/chartPalette"
import type { CategoryRank } from "@/types/api"

type Entry = {
  kind: "category" | "other" | "savings" | "deficit" | "refund" | "reversal"
  name: string
  value: number
  color: string
  categoryId?: number | null
}

export type SankeyNode = Entry & {
  id: string
  side: "source" | "target"
  share: number
  x: number
  y: number
  w: number
  h: number
  rx: number
  index: number
}

export type SankeyLink = {
  id: string
  sourceId: string
  targetId: string
  sourceName: string
  targetName: string
  value: number
  share: number
  color: string
  path: string
}

export type SankeyLayout = {
  sources: SankeyNode[]
  targets: SankeyNode[]
  links: SankeyLink[]
  totalFlow: number
  incomeTotal: number
  expenseTotal: number
  savingsCents: number
}

export type SankeyRows = { incomeRows: readonly CategoryRank[]; expenseRows: readonly CategoryRank[] }

function categories(rows: readonly CategoryRank[], limit: number, otherName: string) {
  const ranked = rows.filter(row => row.amount_cents > 0).sort((a, b) => b.amount_cents - a.amount_cents)
  const entries: Entry[] = ranked.slice(0, limit).map(row => ({
    kind: "category", name: row.name, value: row.amount_cents, categoryId: row.category_id, color: categoryTint(row),
  }))
  const other = ranked.slice(limit).reduce((sum, row) => sum + row.amount_cents, 0)
  if (other) entries.push({ kind: "other", name: otherName, value: other, color: "var(--tone-neutral)" })
  return { entries, total: entries.reduce((sum, entry) => sum + entry.value, 0) }
}

function position(entries: Entry[], side: SankeyNode["side"], x: number, height: number, total: number): SankeyNode[] {
  const padY = 18
  const space = Math.max(0, height - 2 * padY)
  const gap = Math.min(10, space / (2 * entries.length - 1))
  const budget = space - gap * (entries.length - 1)
  const minH = Math.min(8, budget / entries.length)
  // Reserve the smallest nodes first, keeping the remaining heights proportional.
  let remaining = budget
  let weight = total
  for (const { value } of [...entries].sort((a, b) => a.value - b.value)) {
    if (value * remaining / weight >= minH) break
    remaining -= minH
    weight -= value
  }
  let y = padY
  return entries.map((entry, index) => {
    const h = Math.min(Math.max(0, height - padY - y), Math.max(minH, weight ? entry.value * remaining / weight : 0))
    const id = `${side}-${entry.kind}-${entry.categoryId ?? `row-${index}`}`
    const node = { ...entry, id, index, side, x, y, w: 10, h, rx: 4, share: entry.value / total * 100 }
    y += h + gap
    return node
  })
}

function connect(sources: SankeyNode[], targets: SankeyNode[], total: number) {
  const links: SankeyLink[] = []
  let i = 0, j = 0, out = 0, into = 0
  while (i < sources.length && j < targets.length) {
    const src = sources[i], tgt = targets[j]
    const value = Math.min(src.value - out, tgt.value - into)
    const x0 = src.x + src.w, x1 = tgt.x, mx = (x0 + x1) / 2
    const sy0 = src.y + src.h * (out / src.value)
    const ty0 = tgt.y + tgt.h * (into / tgt.value)
    out += value
    into += value
    const sy1 = src.y + src.h * (out / src.value)
    const ty1 = tgt.y + tgt.h * (into / tgt.value)
    links.push({
      id: `${src.id}:${tgt.id}`, sourceId: src.id, targetId: tgt.id,
      sourceName: src.name, targetName: tgt.name, value, share: value / total * 100, color: tgt.color,
      path: `M ${x0} ${sy0} C ${mx} ${sy0}, ${mx} ${ty0}, ${x1} ${ty0} L ${x1} ${ty1} C ${mx} ${ty1}, ${mx} ${sy1}, ${x0} ${sy1} Z`,
    })
    if (out === src.value) { i++; out = 0 }
    if (into === tgt.value) { j++; into = 0 }
  }
  return links
}

export function buildSankeyLayout({
  incomeRows, expenseRows, width = 760, height = 288,
}: SankeyRows & { width?: number; height?: number }): SankeyLayout {
  const { entries: income, total: incomePositive } = categories(incomeRows, 5, "其他收入")
  const { entries: expense, total: expensePositive } = categories(expenseRows, 6, "其他支出")
  if (!incomePositive && !expensePositive) {
    return { sources: [], targets: [], links: [], totalFlow: 0, incomeTotal: 0, expenseTotal: 0, savingsCents: 0 }
  }
  const incomeNet = incomeRows.reduce((sum, row) => sum + row.amount_cents, 0)
  const expenseNet = expenseRows.reduce((sum, row) => sum + row.amount_cents, 0)
  const savingsCents = incomeNet - expenseNet
  // 负净额移至对侧，流带保持正值，储蓄仍按净额计算。
  const refundTotal = expensePositive - expenseNet
  const reversalTotal = incomePositive - incomeNet
  if (refundTotal) income.push({ kind: "refund", name: "退款冲减", value: refundTotal, color: "var(--income)" })
  if (reversalTotal) expense.push({ kind: "reversal", name: "收入冲减", value: reversalTotal, color: "var(--chart-expense)" })
  const totalFlow = Math.max(incomePositive + refundTotal, expensePositive + reversalTotal)
  const totals = { totalFlow, incomeTotal: incomeNet, expenseTotal: expenseNet, savingsCents }
  if (savingsCents > 0) {
    expense.push({ kind: "savings", name: "本期储蓄", value: savingsCents, color: "var(--income)" })
  } else if (savingsCents < 0) {
    income.push({ kind: "deficit", name: "动用存款", value: -savingsCents, color: "var(--danger)" })
  }
  const sources = position(income, "source", 138, height, totalFlow)
  const targets = position(expense, "target", width - 148, height, totalFlow)
  return { ...totals, sources, targets, links: connect(sources, targets, totalFlow) }
}
