// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import * as core from "./core"
import * as bridge from "./platform/bridge"
import type { Account, Transaction } from "./types/api"
import { AccountDetailPanel } from "./features/accounts/AccountDetailPanel"
import { CategoryDonutCard } from "./features/analytics/CategoryDonutCard"
import { CategoryBudgetGrid } from "./features/budgets/CategoryBudgetGrid"
import { LedgerRow } from "./features/ledger/LedgerRow"
import { QuickEntryRefundBanner } from "./features/ledger/QuickEntryRefundBanner"
import { DuplicateSuspectBanner } from "./features/ledger/DuplicateSuspectBanner"
import { PendingPaymentsBanner } from "./features/ledger/PendingPaymentsBanner"
import { exportLedgerCsv } from "./features/ledger/api"

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const month = "2026-12"
const tx: Transaction = {
  id: 5, type: "expense", amount_cents: 12345, refunded_cents: 2345, account_id: 1, account_name: "现金",
  category_id: 3, category_name: "餐饮", category_icon: "tag", to_account_id: null, to_account_name: "",
  remark: "午餐", occurred_on: "2026-12-01", tags: [], created_at: "", updated_at: "",
}

function Location() {
  const { pathname, search } = useLocation()
  return <output>{pathname}{search}</output>
}

function wrap(children: ReactNode, hidden = false) {
  return (
    <QueryClientProvider client={client}>
      <core.AppContext.Provider value={{
        user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...core.defaults, hide_amounts: hidden },
      }}>
        <MemoryRouter>{children}<Location /></MemoryRouter>
      </core.AppContext.Provider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
})

it("隐藏金额同时遮蔽账单、退款来源和编辑提示中的所有金额", () => {
  const { container } = render(wrap(<>
    <LedgerRow item={tx} checked={false} onEdit={vi.fn()} onToggle={vi.fn()} />
    <QuickEntryRefundBanner refundSource={tx} />
    <QuickEntryRefundBanner editingExpense={tx} onStartRefund={vi.fn()} />
  </>, true))
  expect(container.textContent).not.toMatch(/123\.45|23\.45|100\.00|¥/)
  expect(screen.getAllByText("••••")).toHaveLength(7)
})

it("明细行独立响应回车与空格，子控件不会触发行编辑", () => {
  const edit = vi.fn()
  const toggle = vi.fn()
  const { container } = render(wrap(<LedgerRow item={tx} checked={false} selectionMode onEdit={edit} onToggle={toggle} />))
  expect(container.querySelector("button button")).toBeNull()
  const row = screen.getByText("午餐").closest('[role="button"]')!
  expect(row.getAttribute("tabindex")).toBe("0")
  for (const key of ["Enter", " "]) {
    expect(fireEvent.keyDown(row, { key })).toBe(false)
    fireEvent.keyDown(screen.getByRole("checkbox"), { key })
  }
  fireEvent.click(screen.getByRole("checkbox"))
  expect(toggle).toHaveBeenCalledWith(tx.id)
  expect(edit).toHaveBeenCalledTimes(2)
  expect(edit).toHaveBeenCalledWith(tx)
})

it("分类预算下钻保留关联退款", () => {
  render(wrap(<CategoryBudgetGrid month={month} onEdit={vi.fn()} onAdd={vi.fn()} items={[{
    id: 1, category_id: 3, category_name: "餐饮", category_icon: "tag", status: "normal",
    limit_cents: 10000, spent_cents: 2000, remaining_cents: 8000, usage_percent: 20,
  }]} />))
  fireEvent.click(screen.getByText("餐饮"))
  screen.getByText("/ledger?month=2026-12&category_id=3")
})

it.each(["expense", "income"] as const)("分类构成全年下钻 %s", (flowType) => {
  render(wrap(<CategoryDonutCard monthValue={month} period="year" flowType={flowType} onFlowTypeChange={vi.fn()}
    rows={[{ category_id: 3, name: "餐饮", amount_cents: 500, percent: 100, icon: "tag" }]} totalCents={500} />))
  fireEvent.click(screen.getByText("餐饮"))
  const params = new URLSearchParams(screen.getByRole("status").textContent?.split("?")[1])
  expect(Object.fromEntries(params)).toEqual({
    start: "2026-01-01", end: "2026-12-31", category_id: "3", ...(flowType === "income" ? { type: "income" } : {}),
  })
})

it("信用卡可还款，超额时可用额度为零且归档后隐藏还款入口", () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const account: Account = {
    id: 2, name: "信用卡", type: "credit", icon: "wallet", balance_cents: 2000, credit_limit_cents: 10000,
    initial_balance_cents: 0, is_archived: false, note: "", sort_order: 1,
  }
  const props = { onRepay: vi.fn(), onEdit: vi.fn(), onAdjust: vi.fn(), onDeleted: vi.fn(), onCreate: vi.fn() }
  const view = render(wrap(<AccountDetailPanel account={account} {...props} />))
  expect(screen.getByText("可用额度").textContent).toContain("¥80.00")
  fireEvent.click(screen.getByText("去还款"))
  expect(props.onRepay).toHaveBeenCalledWith(account)
  view.rerender(wrap(<AccountDetailPanel account={{ ...account, balance_cents: 11000, is_archived: true }} {...props} />))
  expect(screen.getByText("可用额度").textContent).toContain("¥0.00")
  expect(screen.queryByText("去还款")).toBeNull()
})

it("CSV 按月导出，明确日期优先于月份", async () => {
  const download = vi.spyOn(bridge, "download").mockResolvedValue(undefined)
  await exportLedgerCsv("", "", month)
  await exportLedgerCsv("2026-11-01", "", month)
  expect(download.mock.calls.map(([path]) => path)).toEqual([
    "transactions/export/csv?month=2026-12", "transactions/export/csv?start=2026-11-01",
  ])
})

it.each([false, true])("全部保留逐条请求且只刷新一次，首条失败=%s", async (failFirst) => {
  vi.spyOn(bridge, "isOffline").mockReturnValue(false)
  const api = vi.spyOn(bridge, "api").mockResolvedValueOnce({
    items: [6, 7].map((id) => ({ transaction: { ...tx, id }, original: tx, reason: "重复" })),
  })
  if (failFirst) api.mockRejectedValueOnce(new Error("失败"))
  api.mockResolvedValue({})
  const refresh = vi.spyOn(core, "invalidateDomainQueries").mockResolvedValue(undefined)
  const notify = vi.spyOn(core, "notify").mockImplementation(() => {})
  render(wrap(<DuplicateSuspectBanner />))
  fireEvent.click(await screen.findByText("全部保留"))
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining(failFirst ? "1 笔处理失败" : "已全部保留")))
  expect(api.mock.calls.slice(1)).toEqual([6, 7].map((id) => [
    `transactions/${id}/resolve-duplicate`, "POST", { action: "keep" },
  ]))
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledWith("transactions")
})

it("隐藏金额遮蔽信用卡额度进度条与支付通知商户金额", () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const account: Account = {
    id: 2, name: "信用卡", type: "credit", icon: "wallet", balance_cents: 5000, credit_limit_cents: 10000,
    initial_balance_cents: 0, is_archived: false, note: "", sort_order: 1,
  }
  const { container } = render(wrap(<>
    <AccountDetailPanel account={account} onEdit={vi.fn()} onAdjust={vi.fn()} onCreate={vi.fn()} onDeleted={vi.fn()} />
    <PendingPaymentsBanner
      items={[{ hash: "h1", merchant: "星巴克", amount_cents: 3800, source: "wechat", created_at: "2026-12-20T10:00:00Z" }]}
      onConfirm={vi.fn()}
      onDismiss={vi.fn()}
    />
  </>, true))
  expect(container.querySelector<HTMLElement>('[style*="width"]')?.style.width).toBe("0%")
  expect(container.textContent).toContain("收到 1 条支付通知待确认")
  expect(container.textContent).not.toMatch(/星巴克|38\.00|50\.00/)
})
