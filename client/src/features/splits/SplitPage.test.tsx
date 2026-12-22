// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { setOfflineState } from "@/platform/bridge"
import { Tool } from "."
import { detailKey, isPending, type Detail, type SplitItem } from "./api"
import { checkParts, divide } from "./draft"

const transaction = {
  id: 8, type: "expense", remark: "午餐", amount_cents: 101, account_id: 5, account_name: "储蓄卡",
  occurred_on: "2026-10-01", category_name: "餐饮", tags: [], updated_at: "2026-10-01T10:00:00Z",
  to_account_id: null, to_account_name: "", category_id: 7, category_icon: "tag", created_at: "2026-10-01T10:00:00Z",
  refunded_cents: 23,
} as const
const refunds = { 12: "2026-10-01T11:00:00Z" }
const original = [
  { category_id: 7, amount_cents: 80 },
  { category_id: 9, amount_cents: 21 },
]
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const input = (n: number) => screen.getByLabelText(`金额 ${n}（元）`) as HTMLInputElement
const change = (n: number, value: string) => fireEvent.change(input(n), { target: { value } })
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")

function mount({ hidden = false, items = [] as SplitItem[], conflict = false, path = "/tools/splits?tx=8" } = {}) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  let detail = { transaction: { ...transaction, updated_at: String(transaction.updated_at) }, items, refund_versions: refunds }
  const writes: unknown[] = []
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/categories")) return Response.json({ items: [
      { id: 7, name: "餐饮", type: "expense" }, { id: 9, name: "交通", type: "expense" },
      { id: 1, name: "奖金", type: "income" },
    ] })
    if (url.includes("/splits?")) return Response.json({ total: 1, items: [{ ...transaction, split_count: 0 }] })
    if (!url.endsWith("/transactions/8/splits")) throw Error("非预期路径 " + url)
    if (init.method === "GET") return Response.json(detail)
    const body = JSON.parse(String(init.body))
    writes.push({ method: init.method, ...body })
    if (conflict) return Response.json({ error: { message: "退款版本冲突" } }, { status: 409 })
    detail = { ...detail, items: body.items ?? [], transaction: { ...detail.transaction, updated_at: "2026-10-01T12:00:00Z" } }
    return Response.json(detail)
  })
  render(<QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <MemoryRouter initialEntries={[path]}><ConfirmProvider><Tool /></ConfirmProvider></MemoryRouter>
    </AppContext.Provider>
  </QueryClientProvider>)
  return writes
}

afterEach(() => {
  cleanup()
  client.clear()
  setOfflineState(false)
  vi.unstubAllGlobals()
  if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll)
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
})

it("普通支出按原金额补齐余分，提交完整退款版本，取消时必须再次确认并使用新版本", async () => {
  const calls = mount({ path: "/tools/splits" })
  fireEvent.click(await screen.findByText("午餐"))
  await screen.findByText("平均分配")
  fireEvent.keyDown(screen.getByRole("combobox", { name: "分类 2" }), { key: "Enter" })
  expect((await screen.findAllByRole("option")).map(e => e.textContent)).toEqual(["交通"])
  fireEvent.click(screen.getByRole("option", { name: "交通" }))
  click("平均分配")
  expect([input(1).value, input(2).value]).toEqual(["0.51", "0.50"])
  change(1, "0.80")
  expect(screen.getByText(/已超出/).textContent).toContain("¥0.29")
  expect((screen.getByRole("button", { name: "保存拆分" }) as HTMLButtonElement).disabled).toBe(true)
  change(2, "")
  click("填入余款")
  expect(input(2).value).toBe("0.21")
  click("保存拆分")
  await screen.findByText("编辑分类拆分")
  expect(calls).toEqual([{ method: "PUT", items: original, base_updated_at: transaction.updated_at, refund_versions: refunds }])
  click("取消拆分")
  click("取消")
  expect(calls).toHaveLength(1)
  click("取消拆分")
  click("确认取消拆分")
  await screen.findByText("分配金额")
  expect(calls[1]).toEqual({ method: "DELETE", base_updated_at: "2026-10-01T12:00:00Z", refund_versions: refunds })
})

it("版本冲突和后台退款变化均保留本机草稿，刷新需明确同意放弃", async () => {
  const calls = mount({ items: original, conflict: true })
  await screen.findByText("编辑分类拆分")
  click("平均分配")
  click("保存修改")
  await screen.findByText("退款版本冲突")
  expect(input(1).value).toBe("0.51")
  act(() => { client.setQueryData(detailKey(8), { transaction, items: original, refund_versions: { 12: "changed" } }) })
  await screen.findByText(/交易或退款已变化/)
  click("保存修改")
  expect(calls).toHaveLength(1)
  click("刷新交易")
  click("取消")
  expect(input(1).value).toBe("0.51")
  click("刷新交易")
  click("放弃修改")
  await waitFor(() => expect(input(1).value).toBe("0.80"))
})

it("隐藏时不挂载已有金额输入，显式查看后离线仍不能保存或取消", async () => {
  const calls = mount({ hidden: true, items: original })
  await screen.findByText("已隐藏拆分金额")
  expect(screen.queryByDisplayValue("0.80")).toBeNull()
  expect(document.body.textContent).not.toContain("¥")
  click("显示本次编辑金额")
  expect(input(1).value).toBe("0.80")
  act(() => setOfflineState(true))
  click("平均分配")
  click("保存修改")
  click("取消拆分")
  expect(screen.getByRole("alert").textContent).toContain("请联网")
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(calls).toEqual([])
})

it("对极大金额、重复分类与关联退款待同步逐项检查", () => {
  const parts = [1, 2, 3].map(id => ({ category: String(id), amount: "" }))
  const value = Number.MAX_SAFE_INTEGER
  const amounts = divide(parts, value)
  expect(checkParts(amounts, value).items.reduce((sum, i) => sum + i.amount_cents, 0)).toBe(value)
  expect(checkParts([amounts[0], amounts[0]], value).issue).toContain("只能选一次")
  const detail: Detail = { transaction: { ...transaction, tags: [] }, items: original, refund_versions: refunds }
  const pending = { status: "pending", op_id: "1", transaction_id: 12, action: "delete", client_key: "test", created_at: "" } as const
  expect(isPending(detail, [pending])).toBe(true)
  expect(isPending(detail, [{ ...pending, transaction_id: 99 }])).toBe(false)
})
