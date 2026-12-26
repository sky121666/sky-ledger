// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { resetMemoryOfflineStore } from "@/platform/offlineStore"
import { Tool } from "./index"

const before = {
  id: 8, type: "expense", account_name: "零钱", account_id: 1, category_id: null, tags: [], occurred_on: "2026-12-01",
  amount_cents: 850, remark: "午餐", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
}
const current = { ...before, updated_at: "2026-12-01T10:01:00Z", amount_cents: 930, remark: "晚餐" }
const edit = {
  id: 21, transaction_id: 8, before, after: current, changes: ["amount_cents", "remark"], action: "update",
  preview_token: "v21", recorded_at: current.updated_at, can_rollback: true, can_restore: false,
}
const deletion = {
  ...edit, id: 22, before: current, after: null, action: "delete", can_restore: true, can_rollback: false,
  expires_at: "2026-12-31T10:01:00Z", preview_token: "v22",
}
const history = { items: [edit], current, total: 1 }
const trash = { items: [deletion], current: null, total: 1 }
const calls: { path: string; method: string; body: unknown }[] = []
let data: unknown
let fail = false

function mount(path = "/tools/history", Page = Tool) {
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider><Page /></ConfirmProvider>
    </MemoryRouter>
  </QueryClientProvider>)
}

beforeEach(() => {
  setActiveSyncUser(1)
  data = history
  fail = false
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null })
    if (init.method === "POST") {
      if (fail) return Response.json({ error: { code: "409", message: "交易版本已变化" } }, { status: 409 })
      data = { total: 0, items: [], current: path.endsWith("rollback") ? before : null }
      return Response.json(path.endsWith("purge") ? { ok: true } : before)
    }
    if (path.includes("transactions?")) return Response.json({ items: [current], total: 1 })
    return Response.json(data)
  })
})

afterEach(() => {
  cleanup()
  calls.length = 0
  client.clear()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }))
const posts = () => calls.filter(c => c.method === "POST")

it("选取交易并对比修改前后，二次确认前不提交", async () => {
  mount("/tools/history?tab=history")
  fireEvent.click(await screen.findByText("晚餐 · #8"))
  await screen.findByText("修改前")
  expect(calls.at(-1)?.path).toMatch(/transactions\/8\/history\?page=1&page_size=12$/)
  await press("预览回滚")
  const preview = within(await screen.findByRole("dialog"))
  preview.getByText("回滚后")
  const fields = within(preview.getByRole("group", { name: "预览字段" }))
  fields.getByText("¥9.30")
  fields.getByText("¥8.50")
  await press("继续回滚")
  await press("取消")
  expect(posts()).toHaveLength(0)
  await press("继续回滚")
  await press("确认回滚")
  await screen.findByText("暂无历史版本")
  expect(posts()).toEqual([{
    path: "/api/v1/transactions/8/rollback", method: "POST",
    body: { confirm: "rollback", version_id: 21, preview_token: "v21", base_updated_at: current.updated_at },
  }])
})

it("直达交易后发生版本冲突，刷新结果，禁止自动重试", async () => {
  fail = true
  mount("/tools/history?tx=8")
  await screen.findByText("修改交易")
  await press("预览回滚")
  await press("继续回滚")
  data = { ...history, items: [{ ...edit, can_rollback: false }] }
  await press("确认回滚")
  await screen.findByText(/交易版本已变化/)
  await waitFor(() => expect(screen.queryByText("预览回滚")).toBeNull())
  expect(posts()).toHaveLength(1)
})

it.each([["恢复", "restore"], ["永久清除", "purge"]])("回收站操作 %s 只提交预览过的删除版本", async (verb, action) => {
  data = trash
  mount("/tools/history?tab=trash", Tool)
  await screen.findByText(/保留至/)
  await press(verb === "恢复" ? "预览恢复" : verb)
  await press("继续" + verb)
  expect(posts()).toHaveLength(0)
  await press("确认" + verb)
  await screen.findByText("回收站为空")
  expect(posts()).toEqual([{
    path: "/api/v1/transactions/8/" + action, method: "POST",
    body: { confirm: action, version_id: 22, preview_token: "v22", base_updated_at: current.updated_at },
  }])
})

it("撤销批次不提供恢复入口，丢失预览令牌时不能清除", async () => {
  data = { ...trash, items: [{ ...deletion, action: "undo", can_restore: false, preview_token: "" }] }
  mount("/tools/history?tab=trash", Tool)
  await screen.findByText(/不能单独恢复/)
  expect(screen.queryByText("预览恢复")).toBeNull()
  expect((screen.getByRole("button", { name: "永久清除" }) as HTMLButtonElement).disabled).toBe(true)
  expect(posts()).toHaveLength(0)
})

it("从修改历史内页切换至回收站并同步地址参数", async () => {
  function TabView() {
    const { pathname, search } = useLocation()
    return <><Tool /><output data-testid="loc">{pathname}{search}</output></>
  }
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={["/tools/history?tx=8"]}>
      <ConfirmProvider><TabView /></ConfirmProvider>
    </MemoryRouter>
  </QueryClientProvider>)
  await screen.findByText("修改交易")
  data = trash
  fireEvent.click(screen.getByRole("button", { name: "回收站" }))
  await screen.findByText(/保留至/)
  expect(screen.getByTestId("loc").textContent).toBe("/tools/history?tab=trash")
})
