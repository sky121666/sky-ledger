// @vitest-environment jsdom
import { StrictMode } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, useLocation, useNavigationType } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import * as queue from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { batchDeleteTransactions } from "./batchTransactions"
import { Ledger } from "./Page"

const a: Transaction = {
  id: 1, type: "expense", amount_cents: 10000, account_id: 1, account_name: "现金",
  to_account_id: null, to_account_name: "", category_id: null, category_name: "", category_icon: "",
  occurred_on: "2026-12-01", remark: "午餐", tags: [], updated_at: "2026-12-01T12:00:00Z", created_at: "",
}
const b = { ...a, id: 2, remark: "车费", updated_at: "2026-12-01T13:00:00Z" }
const newer = { ...a, amount_cents: 20000, updated_at: "2026-12-01T14:00:00Z", remark: "晚餐" }

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Route() {
  const { search } = useLocation()
  return <output data-testid="route">{useNavigationType()}{search}</output>
}

function setup(action = "", hidden = false) {
  const quick = vi.fn()
  const request = vi.spyOn(bridge, "api").mockImplementation(async (path) => {
    if (path.startsWith("transactions?")) return { items: [a, b], total: 2 }
    if (path.startsWith("transactions/batch-")) return {
      updated: 1, deleted: 1, conflicts: [{ id: a.id, message: "交易已修改", server_transaction: newer }],
    }
    return { items: [] }
  })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/ledger?month=2026-12&tag=abc${action ? "&action=" + action : ""}`]}>
          <AppContext.Provider value={{ user: 7, quick, prefs: { ...defaults, hide_amounts: hidden }, update: vi.fn() }}>
            <ConfirmProvider><Ledger /><Route /></ConfirmProvider>
          </AppContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
  return { request, quick }
}

it.each(["delete", "update"])("批量 %s 在刷新后保留勾选时版本，展示冲突前后并清除选择", async (action) => {
  const { request } = setup()
  await screen.findByText("午餐")
  fireEvent.keyDown(screen.getByRole("button", { name: "工具" }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("menuitem", { name: "批量选择" }))
  fireEvent.click(await screen.findByRole("checkbox", { name: /午餐/ }))
  fireEvent.click(screen.getByRole("checkbox", { name: /车费/ }))
  const key = request.mock.calls.find(([path]) => path.startsWith("transactions?"))![0]
  act(() => { client.setQueryData([key], { items: [newer, b], total: 2 }) })
  await screen.findByRole("checkbox", { name: /晚餐/ })
  if (action === "delete") {
    fireEvent.click(screen.getByText("删除所选"))
    fireEvent.click(await screen.findByRole("button", { name: "删除" }))
  } else {
    fireEvent.click(screen.getByText("批量编辑"))
    fireEvent.click(await screen.findByText("不计统计"))
    fireEvent.click(screen.getByText("应用修改"))
  }
  const dialog = within(await screen.findByRole("dialog", { name: "1 笔未处理" }))
  expect(request).toHaveBeenCalledWith(`transactions/batch-${action}`, "POST", {
    ids: [1, 2], base_versions: { 1: a.updated_at, 2: b.updated_at },
    ...(action === "update" ? { exclude_from_stats: true } : {}),
  })
  expect(dialog.getByText(/交易已修改/)).toBeTruthy()
  expect(dialog.getByText("¥100.00")).toBeTruthy()
  expect(dialog.getByText("¥200.00")).toBeTruthy()
  fireEvent.click(dialog.getByText("返回明细重新选择"))
  expect(screen.queryByText("删除所选")).toBeNull()
})

it("离线批删保留原始版本和交易快照，绕过缺少版本及关联项", async () => {
  vi.spyOn(bridge, "isOffline").mockReturnValue(true)
  const enqueue = vi.spyOn(queue, "enqueueOutboxDelete").mockResolvedValue("待同步")
  const result = await batchDeleteTransactions([
    a, { ...b, updated_at: "" }, { ...a, id: 3, refunded_cents: 1000 }, { ...b, id: 4, refund_of_id: 3 },
  ], 7)
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(7, 1, a.updated_at, a)
  expect(result?.conflicts.map((c) => c.id).sort()).toEqual([2, 3, 4])
  expect(result?.summary).toContain("1 笔删除已存本机")
})

it("批删请求的响应丢失时不拆成多条删除重发", async () => {
  vi.spyOn(bridge, "api").mockRejectedValue(new TypeError("offline"))
  const enqueue = vi.spyOn(queue, "enqueueOutboxDelete")
  expect(await batchDeleteTransactions([a, b], 7)).toBeNull()
  expect(enqueue).not.toHaveBeenCalled()
})

it.each(["quick", "import"])("初始化向导 %s 只消费一次并保留筛选条件", async (action) => {
  const { quick } = setup(action, true)
  await waitFor(() => expect(screen.getByTestId("route").textContent).toBe("REPLACE?month=2026-12&tag=abc"))
  if (action === "quick") {
    expect(quick).toHaveBeenCalledOnce()
    const edit = await screen.findByRole("button", { name: /^编辑 .*午餐/ })
    expect(edit.getAttribute("aria-label")).not.toContain("100.00")
  } else {
    expect(quick).not.toHaveBeenCalled()
    expect(await screen.findByRole("dialog", { name: "导入与导出" })).toBeTruthy()
  }
})

it("混合删除按实际结果区分本机取消、已排队删除和冲突，不因单笔失败中止", async () => {
  vi.spyOn(bridge, "isOffline").mockReturnValue(true)
  const temp = { ...a, id: -10, _pending: true }
  const stale = { ...b, id: -20, _pending: true }
  const enqueue = vi.spyOn(queue, "enqueueOutboxDelete").mockRejectedValueOnce(Error("本机记录已修改")).mockResolvedValue("完成")
  const result = await batchDeleteTransactions([stale, temp, a, b], 7, [{
    op_id: "pending", transaction_id: b.id, action: "update", status: "pending", created_at: "2026-12-01",
  }])
  expect(enqueue.mock.calls).toEqual([
    [7, stale.id, stale.updated_at, stale], [7, temp.id, temp.updated_at, temp], [7, a.id, a.updated_at, a],
  ])
  expect(result?.summary).toBe("1 笔删除已存本机，待同步，已取消 1 笔本机记录")
  expect(result?.conflicts).toEqual([
    { id: b.id, message: expect.stringContaining("待同步") },
    { id: stale.id, message: "本机记录已修改" },
  ])
})
