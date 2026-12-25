import { describe, expect, it } from "vitest"
import type { OutboxItem, Transaction } from "@/types/api"
import { buildLedgerQuery, canEditTransaction, filtersFromParams, hasActiveFilters, pendingTransaction } from "./index"

const baseTx: Transaction = {
  id: 12,
  type: "expense",
  amount_cents: 2500,
  account_id: 2,
  account_name: "招商银行",
  to_account_id: null,
  to_account_name: "",
  category_id: 5,
  category_name: "餐饮",
  category_icon: "utensils",
  tags: ["午餐"],
  occurred_on: "2026-12-10",
  remark: "拉面",
  created_at: "2026-12-10T04:00:00Z",
  updated_at: "2026-12-10T04:00:00Z",
}

describe("transactions query helpers", () => {
  it("filtersFromParams uses fallbackMonth by default and clears month for all=1 or date range", () => {
    expect(filtersFromParams(new URLSearchParams(), "2026-12")).toEqual({
      month: "2026-12",
      q: "",
      type: "",
      account_id: "",
      category_id: "",
      tag: "",
      start: "",
      end: "",
      min_amount_cents: "",
      max_amount_cents: "",
    })

    expect(filtersFromParams(new URLSearchParams("all=1"), "2026-12").month).toBe("")
    expect(filtersFromParams(new URLSearchParams("start=2026-11-01&end=2026-11-30"), "2026-12")).toMatchObject({
      month: "",
      start: "2026-11-01",
      end: "2026-11-30",
    })
  })

  it("filtersFromParams validates dates, month, type and numeric parameters strictly", () => {
    const invalid = filtersFromParams(
      new URLSearchParams("month=2026-13&start=2026-02-30&end=0000-01-01&type=other&account_id=0&category_id=-1&min_amount_cents=1.5&max_amount_cents=abc"),
      "2026-12",
    )
    expect(invalid).toEqual({
      month: "",
      q: "",
      type: "",
      account_id: "",
      category_id: "",
      tag: "",
      start: "",
      end: "",
      min_amount_cents: "",
      max_amount_cents: "",
    })

    const valid = filtersFromParams(
      new URLSearchParams("month=2026-09&type=transfer&account_id=3&category_id=0&min_amount_cents=0&max_amount_cents=5000&q=咖啡&tag=工作"),
      "2026-12",
    )
    expect(valid).toMatchObject({
      month: "2026-09",
      type: "transfer",
      account_id: "3",
      category_id: "0",
      min_amount_cents: "0",
      max_amount_cents: "5000",
      q: "咖啡",
      tag: "工作",
    })
  })

  it("buildLedgerQuery omits empty fields and appends pagination", () => {
    const filters = filtersFromParams(new URLSearchParams("type=expense&category_id=0&q=地铁"), "2026-12")
    expect(buildLedgerQuery(filters, 2, 50)).toBe("month=2026-12&q=%E5%9C%B0%E9%93%81&type=expense&category_id=0&page=2&page_size=50")
  })

  it("hasActiveFilters reflects any filter change or non-default month", () => {
    const base = filtersFromParams(new URLSearchParams(), "2026-12")
    expect(hasActiveFilters(base, "2026-12")).toBe(false)
    expect(hasActiveFilters({ ...base, month: "2026-11" }, "2026-12")).toBe(true)
    expect(hasActiveFilters({ ...base, category_id: "0" }, "2026-12")).toBe(true)
    expect(hasActiveFilters({ ...base, min_amount_cents: "100" }, "2026-12")).toBe(true)
  })
})

describe("transactions editing helpers", () => {
  it("canEditTransaction validates required fields and transfer destination", () => {
    expect(canEditTransaction(baseTx)).toBe(true)
    expect(canEditTransaction({ ...baseTx, id: -3 })).toBe(true)
    expect(canEditTransaction({ ...baseTx, id: 0 })).toBe(false)
    expect(canEditTransaction({ ...baseTx, amount_cents: 0 })).toBe(false)
    expect(canEditTransaction({ ...baseTx, account_id: 0 })).toBe(false)
    expect(canEditTransaction({ ...baseTx, occurred_on: "2026/12/10" })).toBe(false)
    expect(canEditTransaction({ ...baseTx, updated_at: "" })).toBe(false)
    expect(canEditTransaction({ ...baseTx, type: "transfer", to_account_id: null })).toBe(false)
    expect(canEditTransaction({ ...baseTx, type: "transfer", to_account_id: 9 })).toBe(true)
  })

  it("pendingTransaction builds editable synthetic transactions for pending create and update items", () => {
    const createItem: OutboxItem = {
      op_id: "op-create",
      action: "create",
      temp_id: -7,
      status: "pending",
      created_at: "2026-12-10T05:00:00Z",
      payload: {
        type: "expense",
        amount_cents: 1800,
        account_id: 2,
        category_id: 5,
        occurred_on: "2026-12-10",
        remark: "离线咖啡",
        tags: ["通勤"],
      },
      meta: { account_name: "招商银行", category_name: "餐饮", category_icon: "coffee" },
    }
    const created = pendingTransaction(createItem)
    expect(created).toMatchObject({
      id: -7,
      amount_cents: 1800,
      remark: "离线咖啡",
      account_name: "招商银行",
      _pending: true,
    })
    expect(created && canEditTransaction(created)).toBe(true)

    const updateItem: OutboxItem = {
      ...createItem,
      op_id: "op-update",
      action: "update",
      temp_id: undefined,
      transaction_id: 12,
      base_updated_at: "2026-12-10T04:00:00Z",
      meta: { prev_tx: { ...baseTx, refunded_cents: 500 } },
    }
    const updated = pendingTransaction(updateItem)
    expect(updated).toMatchObject({
      id: 12,
      updated_at: "2026-12-10T04:00:00Z",
      refunded_cents: 500,
      _pending: true,
    })

    expect(pendingTransaction({ ...createItem, status: "conflict" })).toBeUndefined()
    expect(pendingTransaction({ ...updateItem, action: "delete" })).toBeUndefined()
    expect(pendingTransaction({ ...createItem, temp_id: 1 })).toBeUndefined()
    expect(pendingTransaction({ ...updateItem, transaction_id: 0 })).toBeUndefined()
  })
})
