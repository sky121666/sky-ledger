// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, useLocation } from "react-router-dom"
import { AppContext, defaults } from "./core"
import { useQuickDialog } from "./features/ledger"
import { RecentCard } from "./features/workspace/PrimaryBentoCards"
import * as bridge from "./platform/bridge"
import * as sync from "./platform/syncQueue"
import type { Transaction, WidgetsBundle } from "./types/api"

const tx: Transaction = {
  id: 42, type: "expense", occurred_on: "2025-03-20", amount_cents: 1850, remark: "咖啡", tags: ["聚餐"],
  account_id: 3, account_name: "工行", to_account_id: null, to_account_name: "", category_id: 8, category_name: "餐饮",
  category_icon: "tag", exclude_from_stats: true, created_at: "2025-03-20T01:00:00Z", updated_at: "2025-03-20T02:00:00Z",
}
const routerPath = "/?month=2025-03&tag=聚餐&type=expense"
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname}{search}</output>
}
function mount(item = tx, hidden = false) {
  const { id, type, occurred_on, amount_cents, remark, account_name, category_name } = item
  const bundle = { month: "2025-03", recent_transactions: [{ id, type, occurred_on, amount_cents, remark, account_name, category_name }] } as WidgetsBundle
  const editTransaction = vi.fn()
  const app = { user: 7, prefs: { ...defaults, hide_amounts: hidden }, update: vi.fn(), quick: vi.fn(), editTransaction }
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={app}>
        <MemoryRouter initialEntries={[routerPath]}><RecentCard data={bundle} /><Location /></MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  return editTransaction
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("从最近交易打开第 42 笔，保留原月份、筛选、滚动和完整编辑版本", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [{ ...tx, id: 43, tags: ["其它"] }, tx] })
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
  const edit = mount()
  const row = screen.getByRole("button", { name: /咖啡/ })
  fireEvent.click(row)
  const detail = within(screen.getByRole("dialog", { name: "交易详情" }))
  expect(await detail.findByText(/聚餐/)).toBeTruthy()
  expect(detail.queryByText(/其它/)).toBeNull()
  expect(api).toHaveBeenCalledWith("transactions?month=2025-03&page=1&page_size=30")
  fireEvent.click(detail.getByRole("button", { name: "关闭" }))
  expect(screen.getByTestId("location").textContent).toBe(routerPath)
  expect(screen.getByRole("button", { name: /咖啡/ })).toBe(row)
  expect(scroll).not.toHaveBeenCalled()
  fireEvent.click(row)
  fireEvent.click(await screen.findByRole("button", { name: "编辑这笔" }))
  expect(edit).toHaveBeenCalledWith(tx)
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.getByTestId("location").textContent).toBe(routerPath)
})

it("明细缺失时只展示遮罩摘要，重试按 ID 核对后才能编辑", async () => {
  vi.spyOn(bridge, "api")
    .mockResolvedValueOnce({ items: [{ ...tx, id: 41 }] })
    .mockResolvedValueOnce({ items: [{ ...tx, updated_at: "" }] })
    .mockResolvedValueOnce({ items: [tx] })
  const edit = mount(tx, true)
  fireEvent.click(screen.getByText("咖啡"))
  expect(await screen.findByText(/仅显示首页摘要/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/18\.50|¥/)
  expect(screen.queryByText("编辑这笔")).toBeNull()
  fireEvent.click(screen.getByText("重试"))
  expect(await screen.findByText("重试")).toBeTruthy()
  expect(screen.queryByText("编辑这笔")).toBeNull()
  expect(edit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("重试"))
  fireEvent.click(await screen.findByText("编辑这笔"))
  expect(edit).toHaveBeenCalledWith(tx)
})

it.each(["create", "update"] as const)("本机 %s 没有月明细缓存时按记录 ID 打开，不请求网络", (action) => {
  const local = { ...tx, id: action === "create" ? -42 : 42 }
  const api = vi.spyOn(bridge, "api")
  vi.spyOn(sync, "useSyncStatus").mockReturnValue({
    syncing: false, pendingCount: 1, conflictCount: 0, offline: true,
    items: [{
      status: "pending", op_id: "queued", action, payload: tx, client_key: "my-draft", created_at: tx.created_at,
      ...(action === "create" ? { temp_id: local.id } : { transaction_id: tx.id, base_updated_at: tx.updated_at }),
    }],
  })
  const edit = mount(local)
  fireEvent.click(screen.getByText("咖啡"))
  fireEvent.click(screen.getByRole("button", { name: "编辑这笔" }))
  expect(api).not.toHaveBeenCalled()
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({
    id: local.id, client_key: "my-draft", amount_cents: 1850, account_id: 3, tags: ["聚餐"], _pending: true,
    updated_at: action === "create" ? tx.created_at : tx.updated_at,
  }))
})

it("支付通知草稿与全局编辑互不覆盖，过期关闭事件不能关闭下一笔", () => {
  const { result } = renderHook(useQuickDialog)
  const { editTransaction, openPendingPayment } = result.current
  const payment = { hash: "h", merchant: "商户", amount_cents: 9300, source: "wechat", created_at: "2025-02-02" }
  act(() => openPendingPayment(payment))
  const closePayment = result.current.closeQuick
  act(() => editTransaction(tx))
  expect(result.current.quickState).toMatchObject({
    open: true, pendingHash: "h", initial: { remark: "商户", occurred_on: "2025-02-02", amount_cents: 9300 },
  })
  act(() => closePayment())
  act(() => editTransaction(tx))
  act(() => closePayment())
  expect(result.current.quickState).toMatchObject({ open: true, initial: tx })
  expect(result.current.quickState.pendingHash).toBeUndefined()
  act(() => result.current.openQuick("下笔"))
  expect(result.current.quickState.initial).toEqual(tx)
})

it("全局编辑拒绝缺失日期、金额、版本或有效 ID 的记录", () => {
  const { result } = renderHook(useQuickDialog)
  for (const patch of [{ occurred_on: "" }, { amount_cents: 0 }, { updated_at: "" }, { id: 0 }]) {
    act(() => result.current.editTransaction({ ...tx, ...patch }))
    expect(result.current.quickState.open).toBe(false)
  }
})

it("移动端抽屉显示转账双方，关闭后保留原列表", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const transfer = { ...tx, type: "transfer" as const, to_account_id: 4, to_account_name: "招行", category_id: null, category_name: "" }
  vi.spyOn(bridge, "api").mockResolvedValue({ items: [transfer] })
  mount(transfer)
  const row = screen.getByRole("button", { name: /咖啡/ })
  fireEvent.click(row)
  const dialog = screen.getByRole("dialog", { name: "交易详情" })
  expect(dialog.hasAttribute("data-vaul-drawer")).toBe(true)
  expect(await within(dialog).findByText("工行 → 招行")).toBeTruthy()
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }))
  expect(screen.getByRole("button", { name: /咖啡/ })).toBe(row)
})
