// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults } from "./core"
import { ConfirmProvider, TipProvider } from "./components/ui"
import { SyncConflictList } from "./components/bento"
import { Quick } from "./features/ledger"
import { setActiveSyncUser, setOfflineState } from "./platform/bridge"
import { resetMemoryOfflineStore } from "./platform/offlineStore"
import * as queue from "./platform/syncQueue"
import { stubOfflineDatabase } from "./test/offlineDatabase"
import type { OutboxItem, Transaction } from "./types/api"

const tx: Transaction = {
  id: 8, type: "expense", amount_cents: 1850, account_id: 1, account_name: "储蓄卡", category_id: 2,
  category_name: "餐饮", category_icon: "coffee", tags: [], to_account_id: null, to_account_name: "",
  occurred_on: "2026-12-18", remark: "咖啡", updated_at: "2026-12-18T07:00:00Z", created_at: "2026-12-18T07:00:00Z",
}
const conflict: OutboxItem = {
  op_id: "queued", action: "update", transaction_id: 8, status: "conflict", payload: tx,
  base_updated_at: tx.updated_at, created_at: tx.updated_at,
  server_transaction: { ...tx, updated_at: "2026-12-18T08:00:00Z", amount_cents: 2500 },
}

beforeEach(() => {
  setActiveSyncUser(1)
  setOfflineState(true)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")))
})
afterEach(() => {
  cleanup()
  client.clear()
  queue.clearSyncMemory()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(view: React.ReactNode, hide = false) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hide }, user: 1, update: vi.fn(), quick: vi.fn() }}>
          <ConfirmProvider><TipProvider>{view}</TipProvider></ConfirmProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

it.each(["保存", "保存并继续"])("A1 %s 遇到真实队列配额错误，保留输入和通知，原表单重试只写一次", async (name) => {
  const db = stubOfflineDatabase()
  const done = vi.fn()
  const close = vi.fn()
  const initial = { amount_cents: 1850, remark: "咖啡", occurred_on: "2026-12-18" }
  client.setQueryData(["accounts"], { items: [{ id: 1, name: "储蓄卡" }] })
  client.setQueryData(["categories?type=expense"], { items: [{ id: 2, name: "餐饮" }] })
  for (const key of ["categories?type=income", "tags", "templates"]) client.setQueryData([key], { items: [] })
  mount(<Quick initial={initial} close={close} onSaved={done} />)
  db.failNext = "quota"
  fireEvent.click(screen.getByRole("button", { name }))
  expect((await screen.findByRole("alert")).textContent).toContain("存储空间不足")
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("18.50")
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("咖啡")
  expect(done).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(queue.getSyncStatus().pendingCount).toBe(0)
  fireEvent.click(screen.getByRole("button", { name }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(queue.getSyncStatus().items).toMatchObject([{ payload: { ...initial, account_id: 1, category_id: 2 } }])
  expect(fetch).not.toHaveBeenCalled()
})

it("硬重复新增、关联退款删除及无服务端版本不能覆盖，未上传新增须确认损失", async () => {
  const resolve = vi.spyOn(queue, "resolveOutboxConflict").mockResolvedValue(undefined)
  const items: OutboxItem[] = [
    { ...conflict, op_id: "create", action: "create" },
    { ...conflict, op_id: "refund", action: "delete", server_transaction: { ...conflict.server_transaction!, refunded_cents: 800 } },
    { ...conflict, op_id: "gone", server_transaction: undefined },
    { ...conflict, op_id: "invalid", status: "error" },
    { ...conflict, op_id: "upload", status: "pending" },
  ]
  const { container } = mount(<SyncConflictList items={items} />, true)
  expect(container.textContent).not.toMatch(/18\.50|25\.00|¥/)
  expect(screen.queryByText("强制覆盖")).toBeNull()
  expect(screen.queryByText("仍要删除")).toBeNull()
  const discard = screen.getAllByRole("button", { name: "放弃本地修改" })
  expect(discard).toHaveLength(4)
  fireEvent.click(discard[0])
  expect(screen.getByRole("alertdialog").textContent).toContain("无法恢复")
  fireEvent.click(screen.getByRole("button", { name: "取消" }))
  await waitFor(() => expect(discard[0].hasAttribute("disabled")).toBe(false))
  expect(resolve).not.toHaveBeenCalled()
})

it("强制覆盖必须确认且不可连续提交", async () => {
  let finish!: () => void
  const resolve = vi.spyOn(queue, "resolveOutboxConflict").mockImplementation(() => new Promise<void>((done) => { finish = done }))
  mount(<SyncConflictList items={[conflict]} />)
  const force = screen.getByText("强制覆盖")
  fireEvent.click(force)
  expect(screen.getByRole("alertdialog").textContent).toContain("其他设备的修改会丢失")
  expect(resolve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "确认覆盖" }))
  await waitFor(() => expect(resolve).toHaveBeenCalledOnce())
  expect(force.hasAttribute("disabled")).toBe(true)
  fireEvent.click(force)
  expect(resolve).toHaveBeenCalledOnce()
  finish()
  await waitFor(() => expect(force.hasAttribute("disabled")).toBe(false))
})

it("联机提交失去响应且本机提交中止，表单明确提示结果未确认，用原键重试后才报告成功", async () => {
  const db = stubOfflineDatabase()
  const done = vi.fn()
  setOfflineState(false)
  const initial = { amount_cents: 1850, remark: "咖啡", occurred_on: "2026-12-18" }
  client.setQueryData(["accounts"], { items: [{ id: 1, name: "储蓄卡" }] })
  client.setQueryData(["categories?type=expense"], { items: [{ id: 2, name: "餐饮" }] })
  for (const key of ["categories?type=income", "tags", "templates"]) client.setQueryData([key], { items: [] })
  mount(<Quick initial={initial} close={vi.fn()} onSaved={done} />)
  db.failNext = "abort"
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  expect((await screen.findByRole("alert")).textContent).toContain("无法确认服务器是否已入账")
  expect(done).not.toHaveBeenCalled()
  const clientKey = (vi.mocked(fetch).mock.calls[0][1]?.headers as Headers).get("Idempotency-Key")
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledOnce()
  expect(queue.getSyncStatus().items).toMatchObject([{ client_key: clientKey, payload: initial }])
})
