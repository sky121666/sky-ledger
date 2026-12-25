// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import * as syncQueue from "@/platform/syncQueue"
import type { OutboxItem, Transaction } from "@/types/api"
import { RecentTransactionDetail } from "./RecentTransactionDetail"

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const remoteTx: Transaction = {
  id: 101,
  type: "transfer",
  amount_cents: 50000,
  account_id: 1,
  account_name: "工资卡",
  to_account_id: 2,
  to_account_name: "信用卡",
  category_id: null,
  category_name: "",
  category_icon: "",
  tags: ["还款", "自动"],
  occurred_on: "2026-12-15",
  remark: "账单还款",
  exclude_from_stats: true,
  created_at: "2026-12-15T01:00:00Z",
  updated_at: "2026-12-15T02:00:00Z",
}

function renderDetail(preview: Partial<Transaction>, editTransaction = vi.fn(), close = vi.fn()) {
  const app = { user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn(), editTransaction }
  render(
    <QueryClientProvider client={queryClient}>
      <AppContext.Provider value={app}>
        <RecentTransactionDetail month="2026-12" preview={preview} close={close} />
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  return { editTransaction, close }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.spyOn(syncQueue, "useSyncStatus").mockReturnValue({
    offline: false,
    syncing: false,
    pendingCount: 0,
    conflictCount: 0,
    items: [],
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("RecentTransactionDetail", () => {
  it("loads full remote transaction details and triggers edit callback", async () => {
    vi.spyOn(bridge, "api").mockResolvedValue({ items: [remoteTx] })
    const { editTransaction, close } = renderDetail({
      id: 101,
      type: "transfer",
      amount_cents: 50000,
      occurred_on: "2026-12-15",
      account_name: "工资卡",
      to_account_name: "信用卡",
    })

    const dialog = within(screen.getByRole("dialog", { name: "交易详情" }))
    expect(await dialog.findByText("还款 · 自动")).toBeTruthy()
    expect(dialog.getByText("工资卡 → 信用卡")).toBeTruthy()
    expect(dialog.getByText("不计入收支")).toBeTruthy()

    fireEvent.click(await dialog.findByRole("button", { name: "编辑这笔" }))
    expect(close).toHaveBeenCalledTimes(1)
    expect(editTransaction).toHaveBeenCalledWith(remoteTx)
  })

  it("renders pending local outbox transaction without network fetch", () => {
    const apiSpy = vi.spyOn(bridge, "api")
    const pendingItem: OutboxItem = {
      op_id: "op-local-1",
      action: "create",
      temp_id: -9,
      status: "pending",
      created_at: "2026-12-16T03:00:00Z",
      payload: {
        type: "income",
        amount_cents: 3200,
        account_id: 1,
        category_id: null,
        occurred_on: "2026-12-16",
        remark: "退款入账",
        refund_of_id: 88,
        tags: ["报销"],
      },
      meta: { account_name: "工资卡", category_name: "交通" },
    }
    vi.spyOn(syncQueue, "useSyncStatus").mockReturnValue({
      offline: true,
      syncing: false,
      pendingCount: 1,
      conflictCount: 0,
      items: [pendingItem],
    })

    const { editTransaction, close } = renderDetail({ id: -9, amount_cents: 3200, occurred_on: "2026-12-16" })
    const dialog = within(screen.getByRole("dialog", { name: "交易详情" }))
    expect(dialog.getByText(/退款 \/ 报销 · 待同步/)).toBeTruthy()
    expect(dialog.getByText("报销")).toBeTruthy()
    expect(apiSpy).not.toHaveBeenCalled()

    fireEvent.click(dialog.getByRole("button", { name: "编辑这笔" }))
    expect(close).toHaveBeenCalledTimes(1)
    expect(editTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: -9, _pending: true, refund_of_id: 88 }))
  })

  it("shows fallback summary and retries when remote record is missing", async () => {
    const apiSpy = vi.spyOn(bridge, "api")
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({ items: [remoteTx] })

    renderDetail({ id: 101, type: "transfer", amount_cents: 50000, occurred_on: "2026-12-15", remark: "账单还款" })
    const dialog = within(screen.getByRole("dialog", { name: "交易详情" }))
    expect(await dialog.findByText(/未能核对这笔交易/)).toBeTruthy()
    expect(dialog.queryByRole("button", { name: "编辑这笔" })).toBeNull()

    fireEvent.click(dialog.getByRole("button", { name: "重试" }))
    expect(await dialog.findByRole("button", { name: "编辑这笔" })).toBeTruthy()
    expect(apiSpy).toHaveBeenCalledTimes(2)
  })
})
