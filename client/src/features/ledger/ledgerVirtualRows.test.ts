import { describe, expect, it } from "vitest"
import type { Transaction } from "@/types/api"
import { groupTransactionsByDate } from "./LedgerSummaryStrip"
import { estimateLedgerRowSize, flattenLedgerGroups } from "./ledgerVirtualRows"

const baseTx: Transaction = {
  id: 1,
  type: "expense",
  amount_cents: 1200,
  account_id: 1,
  account_name: "现金",
  to_account_id: null,
  to_account_name: "",
  category_id: 1,
  category_name: "餐饮",
  category_icon: "utensils",
  occurred_on: "2026-10-12",
  remark: "午餐",
  tags: [],
  exclude_from_stats: false,
  created_at: "2026-10-12T12:00:00Z",
  updated_at: "2026-10-12T12:00:00Z",
}

describe("ledgerVirtualRows", () => {
  it("空分组返回空数组", () => {
    expect(flattenLedgerGroups([])).toEqual([])
  })

  it("按日扁平化为 header 与 tx 交替行并保留分组与行索引", () => {
    const items: Transaction[] = [
      { ...baseTx, id: 101, occurred_on: "2026-10-12", amount_cents: 1500 },
      { ...baseTx, id: 102, occurred_on: "2026-10-12", type: "income", amount_cents: 5000 },
      { ...baseTx, id: 103, occurred_on: "2026-10-11", amount_cents: 2200 },
    ]
    const groups = groupTransactionsByDate(items)
    const rows = flattenLedgerGroups(groups)

    expect(rows).toHaveLength(5)
    expect(rows[0]).toMatchObject({
      kind: "header",
      key: "header:2026-10-12",
      date: "2026-10-12",
      groupIndex: 0,
      incomeCents: 5000,
      expenseCents: 1500,
      count: 2,
    })
    expect(rows[1]).toMatchObject({ kind: "tx", key: "tx:101", date: "2026-10-12", rowIndex: 0 })
    expect(rows[2]).toMatchObject({ kind: "tx", key: "tx:102", date: "2026-10-12", rowIndex: 1 })
    expect(rows[3]).toMatchObject({
      kind: "header",
      key: "header:2026-10-11",
      date: "2026-10-11",
      groupIndex: 1,
      expenseCents: 2200,
      count: 1,
    })
    expect(rows[4]).toMatchObject({ kind: "tx", key: "tx:103", date: "2026-10-11", rowIndex: 0 })
    expect(rows[1].label).toBe(rows[0].label)
    expect(rows[4].label).toBe(rows[3].label)
  })

  it("估算首组与后续分组头及交易行高度合理", () => {
    const groups = groupTransactionsByDate([
      { ...baseTx, id: 1, occurred_on: "2026-10-12" },
      { ...baseTx, id: 2, occurred_on: "2026-10-11" },
    ])
    const rows = flattenLedgerGroups(groups)
    expect(estimateLedgerRowSize(rows[0])).toBeGreaterThan(0)
    expect(estimateLedgerRowSize(rows[2])).toBeGreaterThan(estimateLedgerRowSize(rows[0]))
    expect(estimateLedgerRowSize(rows[1])).toBeGreaterThan(0)
    expect(estimateLedgerRowSize(undefined)).toBeGreaterThan(0)
  })
})
