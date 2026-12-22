// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import * as core from "@/core"
import * as queue from "@/platform/syncQueue"
import type { DuplicateSuspectItem, OutboxItem, Transaction } from "@/types/api"
import { DuplicateSuspectBanner } from "./DuplicateSuspectBanner"

const original: Transaction = {
  id: 41, type: "expense", occurred_on: "2026-03-20", amount_cents: 10000, account_id: 1, account_name: "工行",
  category_id: 1, category_name: "餐饮", category_icon: "tag", to_account_id: null, to_account_name: "", tags: [],
  remark: "午餐", created_at: "2026-03-20T01:00:00Z", updated_at: "2026-03-20T01:00:00Z",
}
const transaction = {
  ...original, id: 42, amount_cents: 20000, account_id: 2, account_name: "招行", suspect_of_id: 41, updated_at: "2026-03-20T02:00:00Z",
}
const pair = { original, transaction, reason: "同日 · 备注相似" }
const queued: OutboxItem = {
  action: "update", op_id: "queued", status: "pending", transaction_id: 42, created_at: transaction.updated_at,
}

function mount(opts: { row?: DuplicateSuspectItem; hidden?: boolean; conflict?: boolean; outbox?: OutboxItem[] } = {}) {
  const posts: unknown[] = []
  const notify = vi.spyOn(core, "notify").mockImplementation(() => {})
  const state = queue.getSyncStatus()
  const status = vi.spyOn(queue, "getSyncStatus").mockReturnValue({ ...state, items: opts.outbox ?? [] })
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      expect(url).toMatch(/transactions\/42\/resolve-duplicate$/)
      posts.push(JSON.parse(String(init.body)))
      if (opts.conflict) return Response.json({ error: { message: "原交易版本核对失败，交易已修改，请核对后重新选择" } }, { status: 409 })
      return Response.json({ ok: true })
    }
    const refreshed = { ...pair, original: { ...original, amount_cents: 12500, updated_at: "2026-03-20T03:00:00Z" } }
    return Response.json({ items: !posts.length ? [opts.row ?? pair] : opts.conflict ? [refreshed] : [] })
  })
  vi.stubGlobal("fetch", fetch)
  render(
    <QueryClientProvider client={core.client}>
      <core.AppContext.Provider value={{ prefs: { ...core.defaults, hide_amounts: !!opts.hidden }, user: 7, quick: vi.fn(), update: vi.fn() }}>
        <ConfirmProvider><DuplicateSuspectBanner /></ConfirmProvider>
      </core.AppContext.Provider>
    </QueryClientProvider>,
  )
  return { fetch, notify, posts, setOutbox: (items: OutboxItem[]) => status.mockReturnValue({ ...state, items }) }
}

afterEach(() => {
  cleanup()
  core.client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function merge() {
  fireEvent.click(await screen.findByRole("button", { name: "合并去重" }))
}
function confirmMerge() {
  fireEvent.click(screen.getByRole("button", { name: "确认合并" }))
}

it("展示原交易和新交易金额，取消不修改，确认只提交所见双方版本", async () => {
  const { posts } = mount({ outbox: [{ ...queued, transaction_id: 99 }] })
  expect(await screen.findByText("¥100.00")).toBeTruthy()
  expect(screen.getByText("¥200.00")).toBeTruthy()
  await merge()
  const dialog = within(screen.getByRole("alertdialog", { name: "合并这两笔交易？" }))
  expect(dialog.getByText(/保留原交易.*100\.00.*删除新交易.*200\.00/)).toBeTruthy()
  fireEvent.click(dialog.getByRole("button", { name: "取消" }))
  expect(posts).toHaveLength(0)
  await merge()
  confirmMerge()
  await waitFor(() => expect(screen.queryByText("合并去重")).toBeNull())
  expect(posts).toEqual([{ action: "merge", base_updated_at: transaction.updated_at, original_updated_at: original.updated_at }])
})

it("隐藏金额时列表和确认框都不暴露交易金额", async () => {
  mount({ hidden: true })
  await merge()
  expect(screen.getByRole("alertdialog").textContent).toContain("****")
  expect(document.body.textContent).not.toMatch(/¥|100\.00|200\.00/)
})

it.each(["transaction", "original"] as const)("缺少 %s 版本时拒绝合并", async (side) => {
  const { posts, notify } = mount({ row: { ...pair, [side]: { ...pair[side], updated_at: "  " } } })
  await merge()
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/缺少.*版本/))
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(posts).toHaveLength(0)
})

it.each([41, 42])("交易 %i 有未同步修改时拒绝合并", async (id) => {
  const { posts, notify } = mount({ outbox: [{ ...queued, transaction_id: id }] })
  await merge()
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/待同步/))
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(posts).toHaveLength(0)
})

it("等待确认期间新增关联退款，确认时二次检查队列", async () => {
  const { posts, notify, setOutbox } = mount()
  await merge()
  setOutbox([{ ...queued, action: "create", transaction_id: undefined, payload: { ...original, type: "income", refund_of_id: 41 } }])
  confirmMerge()
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringMatching(/待同步/)))
  expect(posts).toHaveLength(0)
})

it.each(["transaction", "original"] as const)("确认期间后台刷新 %s 版本，不将新值自动作为已确认版本", async (side) => {
  const { posts, notify } = mount()
  await merge()
  const changed = { ...pair[side], amount_cents: 32000, updated_at: "2026-03-20T04:00:00Z" }
  core.client.setQueryData(["transactions/duplicates"], { items: [{ ...pair, [side]: changed }] })
  expect(await screen.findByText("¥320.00")).toBeTruthy()
  confirmMerge()
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringMatching(/重新核对/)))
  expect(posts).toHaveLength(0)
})

it("服务端 409 后展示变更、刷新双方金额且不自动重试", async () => {
  const { fetch, posts, notify } = mount({ conflict: true })
  await merge()
  confirmMerge()
  expect(await screen.findByText("¥125.00")).toBeTruthy()
  expect(screen.queryByText("¥100.00")).toBeNull()
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("交易已修改"))
  expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"])
  expect(posts).toHaveLength(1)
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

it.each([["保留两笔", "keep"], ["不再提醒同类", "ignore_rule"]])("%s 保持原请求体", async (label, action) => {
  const { posts } = mount()
  fireEvent.click(await screen.findByRole("button", { name: label }))
  await waitFor(() => expect(posts).toEqual([{ action }]))
})
