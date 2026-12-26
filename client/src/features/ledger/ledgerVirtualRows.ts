import type { Transaction } from "@/types/api"
import type { TransactionDayGroup } from "./LedgerSummaryStrip"

export type LedgerVirtualRow =
  | {
      kind: "header"
      key: string
      date: string
      label: string
      groupIndex: number
      incomeCents: number
      expenseCents: number
      count: number
    }
  | {
      kind: "tx"
      key: string
      date: string
      label: string
      tx: Transaction
      rowIndex: number
    }

export function flattenLedgerGroups(groups: TransactionDayGroup[]): LedgerVirtualRow[] {
  const rows: LedgerVirtualRow[] = []
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex]
    rows.push({
      kind: "header",
      key: `header:${group.date}`,
      date: group.date,
      label: group.label,
      groupIndex,
      incomeCents: group.incomeCents,
      expenseCents: group.expenseCents,
      count: group.items.length,
    })
    for (let rowIndex = 0; rowIndex < group.items.length; rowIndex++) {
      const tx = group.items[rowIndex]
      rows.push({
        kind: "tx",
        key: `tx:${tx.id}`,
        date: group.date,
        label: group.label,
        tx,
        rowIndex,
      })
    }
  }
  return rows
}

export function estimateLedgerRowSize(row?: LedgerVirtualRow): number {
  if (!row) return 52
  if (row.kind === "header") return row.groupIndex > 0 ? 54 : 34
  return 54
}
