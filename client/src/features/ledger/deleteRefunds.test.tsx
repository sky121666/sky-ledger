// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import * as core from "@/core"
import * as bridge from "@/platform/bridge"
import * as queue from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { Quick } from "./QuickEntryModal"

const transaction: Transaction = {
  id: 1, type: "expense", amount_cents: 10000, refunded_cents: 3500, account_id: 1, account_name: "现金",
  to_account_id: null, to_account_name: "", category_id: null, category_name: "", category_icon: "",
  occurred_on: "2026-12-01", remark: "外套", tags: [], updated_at: "2026-12-01T12:00:00Z", created_at: "",
}
const refunds: Transaction[] = [
  { ...transaction, id: 2, type: "income", refund_of_id: 1, amount_cents: 3000, remark: "退差价", updated_at: "v2" },
  { ...transaction, id: 3, type: "income", refund_of_id: 1, amount_cents: 500, remark: "次月退款", updated_at: "v3", occurred_on: "2027-01-03", exclude_from_stats: true },
]
const target = { ...transaction, id: 4, remark: "新外套", updated_at: "target", refunded_cents: 0 }
const path = "transactions/1/delete-with-refunds"

afterEach(() => {
  cleanup()
  core.client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup({ hidden = false, offline = false, fail = false, ordinary = false } = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const close = vi.fn()
  const notify = vi.spyOn(core, "notify").mockImplementation(() => {})
  const enqueue = vi.spyOn(queue, "deleteTransactionOfflineAware").mockResolvedValue("待同步")
  vi.spyOn(bridge, "isOffline").mockReturnValue(offline)
  const request = vi.spyOn(bridge, "api").mockImplementation(async (route) => {
    if (route === "transactions/1/delete-preview") return { transaction, refunds: ordinary ? [] : refunds }
    if (route.startsWith("transactions?")) return {
      items: [transaction, { ...target, id: 5, remark: "额度不足", refunded_cents: 6600 }, target], total: 3,
    }
    if (route === path) {
      if (fail) throw new TypeError("disconnected")
      return { deleted: 1 }
    }
    if (route === "accounts") return { items: [{ id: 1, name: "现金", icon: "wallet" }] }
    return { items: [] }
  })
  const initial = ordinary ? { ...transaction, refunded_cents: 0 } : transaction
  render(
    <QueryClientProvider client={core.client}>
      <MemoryRouter>
        <core.AppContext.Provider value={{ prefs: { ...core.defaults, hide_amounts: hidden }, user: 7, quick: vi.fn(), update: vi.fn() }}>
          <TipProvider><ConfirmProvider><Quick initial={initial} close={close} /></ConfirmProvider></TipProvider>
        </core.AppContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole("button", { name: "删除交易" }))
  return { close, notify, enqueue, request, initial }
}

it.each([
  ["delete", "一起删除", "一起删除 3 笔"],
  ["keep_income", "保留为独立收入", "保留收入并删除原支出"],
  ["relink", "改关联到另一笔支出", "改关联并删除原支出"],
])("从编辑页预览全部退款再确认 %s", async (action, option, confirmLabel) => {
  const { close, request, enqueue } = await setup()
  const dialog = within(await screen.findByRole("dialog", { name: "删除有关联退款的支出？" }))
  expect(dialog.getByText(/次月退款/).textContent).toContain("不计统计")
  expect(dialog.getByText("¥70.00")).toBeTruthy()
  expect(dialog.getByRole("radio", { name: /保留为独立收入/ }).closest("label")?.textContent).toContain("收入变化 +¥30.00")
  expect(dialog.getByRole("button", { name: "确认删除" }).hasAttribute("disabled")).toBe(true)
  fireEvent.click(dialog.getByText(option))
  if (action === "relink") {
    expect(dialog.getByRole("button", { name: confirmLabel }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(await dialog.findByRole("button", { name: /新外套/ }))
    expect(dialog.queryByText(/额度不足/)).toBeNull()
  }
  fireEvent.click(dialog.getByRole("button", { name: confirmLabel }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(request).toHaveBeenCalledWith(path, "POST", {
    action, base_updated_at: transaction.updated_at, refund_versions: { 2: "v2", 3: "v3" },
    ...(action === "relink" ? { target_id: 4, target_updated_at: "target" } : {}),
  })
  expect(enqueue).not.toHaveBeenCalled()
})

it("隐藏金额时遮蔽退款影响，提交断网保留弹窗且不排队普通删除", async () => {
  const { close, enqueue } = await setup({ hidden: true, fail: true })
  const dialog = await screen.findByRole("dialog", { name: "删除有关联退款的支出？" })
  expect(dialog.textContent).not.toContain("¥")
  fireEvent.click(within(dialog).getByText("一起删除"))
  fireEvent.click(within(dialog).getByText("一起删除 3 笔"))
  expect((await within(dialog).findByRole("alert")).textContent).toContain("无法确认删除结果")
  expect(close).not.toHaveBeenCalled()
  expect(enqueue).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByText("取消"))
  expect(screen.getByRole("button", { name: "删除交易" }).hasAttribute("disabled")).toBe(false)
})

it("离线时阻止关联删除", async () => {
  const { close, notify, enqueue, request } = await setup({ offline: true })
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("联网"))
  expect(request.mock.calls.some(([route]) => route.includes("delete-"))).toBe(false)
  expect(enqueue).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})

it.each([true, false])("普通支出仍带原始版本删除，离线 %s", async (offline) => {
  const { enqueue, initial, close } = await setup({ ordinary: true, offline })
  fireEvent.click(await screen.findByRole("button", { name: "删除" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(7, 1, transaction.updated_at, initial)
})
