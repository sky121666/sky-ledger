// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { clearAuthToken, getAuthToken, setAuthToken } from "./platform/bridge"
import { stubOfflineDatabase } from "./test/offlineDatabase"
import { resetMemoryOfflineStore } from "./platform/offlineStore"
import { applyAccountsOverlay, applyBundleOverlay, applyTransactionsOverlay } from "./platform/syncOverlay"
import {
  clearSyncMemory,
  enqueueOutboxCreate,
  enqueueOutboxDelete,
  enqueueOutboxUpdate,
  flushOutbox,
  hydrateOutbox,
  resolveOutboxConflict,
} from "./platform/syncQueue"
import type { AccountsResponse, Transaction, TransactionsResponse, WidgetsBundle } from "./types/api"

beforeEach(() => { stubOfflineDatabase() })

afterEach(() => {
  clearSyncMemory()
  localStorage.clear()
  sessionStorage.clear()
  resetMemoryOfflineStore()
  vi.unstubAllGlobals()
})

it("持久化原生 token 并自动迁移旧 sessionStorage token", () => {
  sessionStorage.setItem("token", "legacy-tok-123")
  expect(getAuthToken()).toBe("legacy-tok-123")
  expect(sessionStorage.getItem("token")).toBeNull()
  expect(localStorage.getItem("sky_native_token_v2")).toBe("legacy-tok-123")
  setAuthToken("next-tok-456")
  expect(getAuthToken()).toBe("next-tok-456")
  clearAuthToken()
  expect(getAuthToken()).toBeNull()
})

it("离线队列合并：新增→改临时记录→删临时记录抵消", async () => {
  await hydrateOutbox(1)
  const basePayload = {
    type: "expense" as const,
    amount_cents: 1200,
    account_id: 1,
    to_account_id: null,
    category_id: 2,
    tags: [],
    occurred_on: "2026-12-21",
    remark: "咖啡",
  }
  await enqueueOutboxCreate(1, "ck-1", basePayload, { account_name: "现金", category_name: "饮品" })
  let items = await hydrateOutbox(1)
  expect(items.length).toBe(1)
  const tempId = items[0].temp_id!
  expect(tempId).toBeLessThan(0)

  await enqueueOutboxUpdate(1, tempId, { ...basePayload, amount_cents: 1800, remark: "大杯咖啡" })
  items = await hydrateOutbox(1)
  expect(items.length).toBe(1)
  expect(items[0].action).toBe("create")
  expect(items[0].payload?.amount_cents).toBe(1800)
  expect(items[0].client_key).toBe("ck-1")

  await enqueueOutboxDelete(1, tempId)
  items = await hydrateOutbox(1)
  expect(items.length).toBe(0)
})

it("离线编辑与删除合并保留初始 base_updated_at", async () => {
  await hydrateOutbox(1)
  const p = {
    type: "expense" as const,
    amount_cents: 2500,
    account_id: 1,
    to_account_id: null,
    category_id: 2,
    tags: [],
    occurred_on: "2026-12-21",
    remark: "午饭",
  }
  await enqueueOutboxUpdate(1, 42, p, "2026-12-21T01:00:00Z")
  await enqueueOutboxUpdate(1, 42, { ...p, amount_cents: 3000 }, "2026-12-21T02:00:00Z")
  let items = await hydrateOutbox(1)
  expect(items.length).toBe(1)
  expect(items[0].base_updated_at).toBe("2026-12-21T01:00:00Z")
  expect(items[0].payload?.amount_cents).toBe(3000)

  await enqueueOutboxDelete(1, 42, "2026-12-21T03:00:00Z")
  items = await hydrateOutbox(1)
  expect(items.length).toBe(1)
  expect(items[0].action).toBe("delete")
  expect(items[0].base_updated_at).toBe("2026-12-21T01:00:00Z")
})

it("仅覆盖已核对的服务端版本，禁止放弃待同步操作", async () => {
  await hydrateOutbox(1)
  await enqueueOutboxUpdate(1, 9, {
    type: "expense",
    amount_cents: 5000,
    account_id: 1,
    to_account_id: null,
    category_id: null,
    tags: [],
    occurred_on: "2026-12-21",
    remark: "冲突测试",
  }, "2026-12-21T00:00:00Z")

  const firstOpId = (await hydrateOutbox(1))[0].op_id
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({
      results: [{ op_id: firstOpId, status: "conflict", message: "已被修改", server_transaction: { id: 9, updated_at: "2026-12-22T00:00:00Z" } }],
    }))
    .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { operations: [{ op_id: string }] }
      return Response.json({ results: [{ op_id: body.operations[0].op_id, status: "applied" }] })
    })
  vi.stubGlobal("fetch", fetchMock)

  const first = await flushOutbox(1)
  expect(first.conflicts).toBe(1)
  let items = await hydrateOutbox(1)
  expect(items[0].status).toBe("conflict")

  await resolveOutboxConflict(1, items[0].op_id, "force")
  const sentBody = JSON.parse(String(fetchMock.mock.calls[1][1].body))
  expect(sentBody.operations[0].force).toBeUndefined()
  expect(sentBody.operations[0].op_id).not.toBe(firstOpId)
  expect(sentBody.operations[0].base_updated_at).toBe("2026-12-22T00:00:00Z")
  expect(await hydrateOutbox(1)).toHaveLength(0)

  await enqueueOutboxUpdate(1, 10, {
    type: "expense", amount_cents: 100, account_id: 1, to_account_id: null, category_id: null, tags: [], occurred_on: "2026-12-21", remark: "丢弃测试",
  }, "2026-12-21T00:00:00Z")
  items = await hydrateOutbox(1)
  await expect(resolveOutboxConflict(1, items[0].op_id, "discard")).rejects.toThrow("无法继续处理")
  fetchMock.mockResolvedValueOnce(Response.json({ results: [{ op_id: items[0].op_id, status: "error", message: "交易无效" }] }))
  expect((await flushOutbox(1)).conflicts).toBe(1)
  await resolveOutboxConflict(1, items[0].op_id, "discard")
  expect(await hydrateOutbox(1)).toHaveLength(0)
})

it("乐观叠加正确区分资产与负债账户符号，并在列表标注待同步", () => {
  const accounts: AccountsResponse = {
    items: [
      { id: 1, name: "现金", type: "cash", icon: "banknote", initial_balance_cents: 10000, balance_cents: 10000, credit_limit_cents: 0, note: "", is_archived: false, sort_order: 0 },
      { id: 2, name: "信用卡", type: "credit", icon: "credit-card", initial_balance_cents: 5000, balance_cents: 5000, credit_limit_cents: 100000, note: "", is_archived: false, sort_order: 1 },
    ],
    net_worth: { total_assets_cents: 10000, total_liabilities_cents: 5000, net_assets_cents: 5000 },
  }
  const overlaidAcc = applyAccountsOverlay(accounts, [
    { op_id: "1", action: "create", temp_id: -1, status: "pending", created_at: "2026-12-21T00:00:00Z", payload: { type: "expense", amount_cents: 2000, account_id: 1, tags: [], occurred_on: "2026-12-21", remark: "午饭" } },
    { op_id: "2", action: "create", temp_id: -2, status: "pending", created_at: "2026-12-21T00:00:01Z", payload: { type: "expense", amount_cents: 3000, account_id: 2, tags: [], occurred_on: "2026-12-21", remark: "网购" } },
  ])
  expect(overlaidAcc.items[0].balance_cents).toBe(8000)
  expect(overlaidAcc.items[1].balance_cents).toBe(8000)
  expect(overlaidAcc.net_worth.net_assets_cents).toBe(0)

  const txBase: TransactionsResponse = { items: [], total: 0, income_cents: 0, expense_cents: 0, page: 1, page_size: 30 }
  const overlaidTx = applyTransactionsOverlay("transactions?month=2026-12&page=1", txBase, [
    { op_id: "1", action: "create", temp_id: -1, status: "pending", created_at: "2026-12-21T00:00:00Z", payload: { type: "expense", amount_cents: 2000, account_id: 1, tags: [], occurred_on: "2026-12-21", remark: "午饭" } },
  ])
  expect(overlaidTx.items[0]._pending).toBe(true)
  expect(overlaidTx.expense_cents).toBe(2000)
})

it("连续离线编辑及改后删除保留原始 prev_tx，登出 clearSyncMemory 隔离跨用户状态", async () => {
  await hydrateOutbox(1)
  const origTx: Transaction = {
    id: 77, type: "expense", amount_cents: 1000, account_id: 1, account_name: "现金",
    to_account_id: null, to_account_name: "", category_id: null, category_name: "", category_icon: "",
    tags: [], occurred_on: "2026-12-21", remark: "原记录", created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
  }
  const fakeEditedTx: Transaction = { ...origTx, amount_cents: 2500, _pending: true }
  await enqueueOutboxUpdate(1, 77, { type: "expense", amount_cents: 2500, account_id: 1, occurred_on: "2026-12-21", remark: "改1" }, origTx.updated_at, { prev_tx: origTx })
  await enqueueOutboxUpdate(1, 77, { type: "expense", amount_cents: 4000, account_id: 1, occurred_on: "2026-12-21", remark: "改2" }, origTx.updated_at, { prev_tx: fakeEditedTx })
  let items = await hydrateOutbox(1)
  expect(items[0].meta?.prev_tx?.amount_cents).toBe(1000)

  await enqueueOutboxDelete(1, 77, origTx.updated_at, { ...origTx, amount_cents: 4000, remark: "改2", _pending: true })
  items = await hydrateOutbox(1)
  expect(items[0].action).toBe("delete")
  expect(items[0].meta?.prev_tx?.amount_cents).toBe(1000)

  const accWithLending: AccountsResponse = {
    items: [
      { id: 1, name: "现金", type: "cash", icon: "banknote", initial_balance_cents: 10000, balance_cents: 9000, credit_limit_cents: 0, note: "", is_archived: false, sort_order: 0 },
      { id: 2, name: "旧卡", type: "bank", icon: "wallet", initial_balance_cents: 50000, balance_cents: 50000, credit_limit_cents: 0, note: "", is_archived: true, sort_order: 1 },
    ],
    net_worth: { total_assets_cents: 12000, total_liabilities_cents: 0, net_assets_cents: 12000, lending_receivable_cents: 3000 },
  }
  const overlaid = applyAccountsOverlay(accWithLending, items)
  expect(overlaid.items[0].balance_cents).toBe(10000)
  expect(overlaid.net_worth.total_assets_cents).toBe(13000)
  expect(overlaid.net_worth.lending_receivable_cents).toBe(3000)

  clearSyncMemory()
  await hydrateOutbox(2)
  expect(await hydrateOutbox(2)).toHaveLength(0)
})

it("离线叠加遵循不计统计、退款冲减支出及金额区间筛选语义", () => {
  const txBase: TransactionsResponse = { items: [], total: 0, income_cents: 0, expense_cents: 30000, page: 1, page_size: 30 }
  const outbox = [
    { op_id: "r1", action: "create" as const, temp_id: -1, status: "pending" as const, created_at: "2026-12-21T00:00:00Z", payload: { type: "income" as const, amount_cents: 10000, account_id: 1, refund_of_id: 5, tags: [], occurred_on: "2026-12-21", remark: "退款" } },
    { op_id: "e1", action: "create" as const, temp_id: -2, status: "pending" as const, created_at: "2026-12-21T00:00:01Z", payload: { type: "expense" as const, amount_cents: 20000, account_id: 1, exclude_from_stats: true, tags: [], occurred_on: "2026-12-21", remark: "垫付" } },
  ]
  const overlaid = applyTransactionsOverlay("transactions?month=2026-12&page=1", txBase, outbox)
  expect(overlaid.income_cents).toBe(0)
  expect(overlaid.expense_cents).toBe(20000)

  const filtered = applyTransactionsOverlay("transactions?min_amount_cents=15000&max_amount_cents=25000&page=1", txBase, outbox)
  expect(filtered.items).toHaveLength(1)
  expect(filtered.items[0].remark).toBe("垫付")

  const bundleBase: WidgetsBundle = {
    month: "2026-12", updated_at: "2026-12-21T00:00:00Z", today_expense_cents: 30000,
    month_income_cents: 0, month_expense_cents: 30000, month_balance_cents: -30000,
    tx_count: 1, savings_rate_bps: 0,
    budget: { spent_cents: 30000, remaining_cents: 0, usage_percent: 0, month_progress_percent: 0, days_remaining: 10, daily_available_cents: 0, status: "unset" },
    sparkline_7d: [], top_categories: [], recent_transactions: [],
    net_worth: { total_assets_cents: 0, total_liabilities_cents: 0, net_assets_cents: 0 },
    accounts_preview: [], alerts: { expiring_soon_count: 0, expired_count: 0, restock_count: 0, upcoming_bills_count: 0, upcoming_bills_cents: 0 },
  }
  const bundleOut = applyBundleOverlay("widgets/bundle?month=2026-12", bundleBase, outbox)
  expect(bundleOut.month_income_cents).toBe(0)
  expect(bundleOut.month_expense_cents).toBe(20000)
  expect(bundleOut.month_balance_cents).toBe(-20000)
})

it("离线退款继承原支出分类筛选与搜索，并联动更新原支出 refunded_cents", () => {
  const origTx: Transaction = {
    id: 50, type: "expense", amount_cents: 30000, refunded_cents: 5000, account_id: 1, account_name: "招行",
    to_account_id: null, to_account_name: "", category_id: 8, category_name: "服饰", category_icon: "shirt",
    tags: [], occurred_on: "2026-12-10", remark: "外套", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z",
  }
  const txBase: TransactionsResponse = { items: [origTx], total: 1, income_cents: 0, expense_cents: 25000, page: 1, page_size: 30 }
  const outboxCreate = [{
    op_id: "rc1", action: "create" as const, temp_id: -1, status: "pending" as const, created_at: "2026-12-21T00:00:00Z",
    payload: { type: "income" as const, amount_cents: 10000, account_id: 1, category_id: null, refund_of_id: 50, tags: [], occurred_on: "2026-12-21", remark: "部分退款" },
    meta: { account_name: "招行", inherited_category_id: 8, category_name: "服饰", category_icon: "shirt" },
  }]
  const byCat = applyTransactionsOverlay("transactions?month=2026-12&category_id=8&page=1", txBase, outboxCreate)
  expect(byCat.items.some((t) => t.id === -1)).toBe(true)
  expect(byCat.items.find((t) => t.id === 50)?.refunded_cents).toBe(15000)

  const bySearch = applyTransactionsOverlay("transactions?month=2026-12&q=服饰&page=1", txBase, outboxCreate)
  expect(bySearch.items.some((t) => t.id === -1)).toBe(true)

  const refTx: Transaction = {
    id: 51, type: "income", amount_cents: 5000, account_id: 1, account_name: "招行",
    to_account_id: null, to_account_name: "", category_id: null, category_name: "服饰", category_icon: "shirt",
    refund_of_id: 50, tags: [], occurred_on: "2026-12-12", remark: "旧退款", created_at: "2026-12-12T00:00:00Z", updated_at: "2026-12-12T00:00:00Z",
  }
  const afterDel = applyTransactionsOverlay("transactions?month=2026-12&page=1", { ...txBase, items: [origTx, refTx], total: 2 }, [
    { op_id: "rd1", action: "delete" as const, transaction_id: 51, status: "pending" as const, created_at: "2026-12-21T00:00:00Z", meta: { prev_tx: refTx } },
  ])
  expect(afterDel.items.find((t) => t.id === 50)?.refunded_cents).toBe(0)
})
