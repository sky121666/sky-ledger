import { afterEach, expect, it } from "vitest"
import type { OutboxItem, Transaction, TransactionsResponse, WidgetsBundle } from "@/types/api"
import { clearSnapshots, overlaySnapshot } from "./syncSnapshots"

const created = "2026-12-20T05:30:00Z"
const body = {
  type: "expense" as const, amount_cents: 1850, account_id: 1, category_id: 1,
  remark: "咖啡", occurred_on: "2026-12-20", tags: [],
}
const pending: OutboxItem = {
  op_id: "local", action: "create", status: "pending", temp_id: -1, created_at: created,
  client_key: "fixture-1", payload: body,
}
const remote: Transaction = {
  ...body, id: 8, client_key: pending.client_key, account_name: "储蓄卡", to_account_id: null,
  to_account_name: "", category_name: "餐饮", category_icon: "coffee", created_at: created, updated_at: created,
}
const path = "transactions?month=2026-12&page=1&page_size=30"
const base: TransactionsResponse = {
  items: [remote], total: 1, income_cents: 0, expense_cents: 1850, page: 1, page_size: 30,
}

afterEach(clearSnapshots)

it("新增回执丢失后，同键远端记录与本机待传同时存在仍仅展示一笔 1850 分", () => {
  const empty = { ...base, items: [], total: 0, expense_cents: 0 }
  expect(overlaySnapshot(path, base, [])).toEqual(base)
  expect(overlaySnapshot(path, empty, [pending])).toMatchObject({
    items: [{ id: -1, client_key: "fixture-1", _pending: true }], total: 1, expense_cents: 1850,
  })
  expect(overlaySnapshot(path, base, [pending])).toEqual(base)
})

it.each([undefined, "", "   "])("缺少有效 client_key（%j）时保留同额的两笔交易", (client_key) => {
  const raw = { ...base, items: [{ ...remote, client_key }] }
  expect(overlaySnapshot(path, raw, [{ ...pending, client_key }])).toMatchObject({
    items: [{ id: -1 }, { id: 8 }], total: 2, expense_cents: 3700,
  })
})

it("只去除同键本机新增，保留其他键和对正式交易的修改、删除", () => {
  const other = { ...pending, op_id: "another", temp_id: -2, client_key: "another" }
  const edit: OutboxItem = {
    ...pending, op_id: "edit", action: "update", transaction_id: 8, temp_id: undefined,
    payload: { ...body, amount_cents: 2300 }, meta: { prev_tx: remote },
  }
  expect(overlaySnapshot(path, base, [pending, other, edit])).toMatchObject({
    items: [{ id: -2 }, { id: 8, _pending: true, amount_cents: 2300 }], total: 2, expense_cents: 4150,
  })
  expect(overlaySnapshot(path, base, [{ ...edit, action: "delete" }])).toMatchObject({
    items: [], total: 0, expense_cents: 0,
  })
})

it("退款键只在 payload 中时，原交易已退金额和退款合计都不再累加", () => {
  const refund = { ...body, type: "income" as const, amount_cents: 250, refund_of_id: 8, client_key: "refund" }
  const raw = {
    ...base, total: 2, expense_cents: 1600,
    items: [{ ...remote, ...refund, id: 9 }, { ...remote, refunded_cents: 250 }],
  }
  expect(overlaySnapshot(path, raw, [{ ...pending, client_key: undefined, payload: refund }])).toEqual(raw)
})

it("首页快照可见同键远端交易时，最近流水、账户、净资产、预算和曲线共用去重后的增量", () => {
  const bundle: WidgetsBundle = {
    month: "2026-12", updated_at: created, today_expense_cents: 1850, tx_count: 1, savings_rate_bps: 0,
    month_income_cents: 0, month_expense_cents: 1850, month_balance_cents: -1850,
    recent_transactions: [remote], top_categories: [],
    accounts_preview: [{ id: 1, name: "储蓄卡", type: "bank", icon: "wallet", balance_cents: 8150, is_liability: false }],
    net_worth: { total_assets_cents: 8150, total_liabilities_cents: 0, net_assets_cents: 8150 },
    sparkline_7d: [{ date: body.occurred_on, income_cents: 0, expense_cents: 1850 }],
    budget: {
      monthly_limit_cents: 10000, spent_cents: 1850, remaining_cents: 8150, usage_percent: 18,
      month_progress_percent: 64, days_remaining: 12, daily_available_cents: 679, status: "normal",
    },
    alerts: { expiring_soon_count: 0, expired_count: 0, restock_count: 0, upcoming_bills_count: 0, upcoming_bills_cents: 0 },
  }
  const home = "widgets/bundle?month=2026-12"
  expect(overlaySnapshot(home, bundle, [pending])).toEqual(bundle)
  const other = { ...pending, op_id: "another", temp_id: -2, client_key: "another", payload: { ...body, amount_cents: 50 } }
  expect(overlaySnapshot(home, bundle, [pending, other])).toMatchObject({
    recent_transactions: [{ id: -2 }, { id: 8 }], tx_count: 2, today_expense_cents: 1900,
    month_expense_cents: 1900, month_balance_cents: -1900, budget: { spent_cents: 1900 },
    accounts_preview: [{ balance_cents: 8100 }], net_worth: { net_assets_cents: 8100 },
    sparkline_7d: [{ expense_cents: 1900 }],
  })
})
