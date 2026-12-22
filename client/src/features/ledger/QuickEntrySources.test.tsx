// @vitest-environment jsdom
import { useState } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { expect, it, vi } from "vitest"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { RecentTransactionDetail } from "@/features/transactions"
import { button, fetchMock, fill, mount, transaction, version } from "@/test/quickEntry"
import { Quick } from "./QuickEntryModal"
import { useQuickDialog } from "./useQuickDialog"

const current = { ...transaction, updated_at: "2026-12-19T10:00:00Z", remark: "服务端修订", amount_cents: 3200 }
function conflict() {
  const versions: (string | null)[] = []
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PUT") {
      const base = new Headers(init.headers).get("If-Unmodified-Since")
      versions.push(base)
      if (base === version) return Response.json({ error: { message: "该交易已被其他设备修改" } }, { status: 409 })
    }
    if (url.endsWith("transactions/42/delete-preview")) return Response.json({ transaction: current, refunds: [] })
    if (url.includes("/transactions?")) return Response.json({ items: [versions.length ? current : transaction] })
    return fetchMock(url, init)
  })
  return versions
}

function Recent() {
  const { quickState, editTransaction, closeQuick } = useQuickDialog()
  const [detail, showDetail] = useState(true)
  return (
    <AppContext.Provider value={{ prefs: defaults, user: 1, quick: vi.fn(), update: vi.fn(), editTransaction }}>
      <button onClick={() => showDetail(true)}>最近交易</button>
      {detail && <RecentTransactionDetail preview={{ id: 42 }} month="2026-12" close={() => showDetail(false)} />}
      {quickState.open && <Quick initial={quickState.initial} close={closeQuick} />}
    </AppContext.Provider>
  )
}

it("首页最近交易的月查询卸载后遇到冲突，重开详情不能继续编辑旧版本", async () => {
  const versions = conflict()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><ConfirmProvider><TipProvider><Recent /></TipProvider></ConfirmProvider></MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByText("编辑这笔"))
  fill("备注", "我的草稿")
  fireEvent.click(button("保存"))
  await screen.findByText(/服务端修订/)
  expect(screen.getByDisplayValue("我的草稿")).toBeTruthy()
  fireEvent.click(button("关闭"))
  fireEvent.click(await screen.findByText("放弃修改"))
  fireEvent.click(await screen.findByText("最近交易"))
  const detail = within(screen.getByRole("dialog"))
  expect(detail.queryByText("咖啡")).toBeNull()
  fireEvent.click(await detail.findByText("编辑这笔"))
  expect(screen.getByDisplayValue("服务端修订")).toBeTruthy()
  expect(versions).toEqual([version])
})

it("普通保存回执按交易编号核对，明确刷新后可用最新版本提交", async () => {
  const versions = conflict()
  mount()
  fireEvent.click(button("保存"))
  fireEvent.click(await screen.findByText("改这笔"))
  fill("备注", "本机修订")
  fireEvent.click(button("保存"))
  await screen.findByText(/服务端修订/)
  expect(screen.getByDisplayValue("本机修订")).toBeTruthy()
  fireEvent.click(button("刷新交易"))
  fireEvent.click(await screen.findByText("放弃修改"))
  await screen.findByDisplayValue("服务端修订")
  expect(versions).toEqual([version])
  fill("备注", "核对后提交")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(versions).toEqual([version, current.updated_at]))
})

it("连续记账纠错遇到冲突，关闭再点改这笔打开最新记录，下一笔草稿不变", async () => {
  const versions = conflict()
  mount()
  fireEvent.click(button("保存并继续"))
  const edit = await screen.findByText("改这笔")
  fill("备注", "下一笔草稿")
  fireEvent.click(edit)
  const editor = within(await screen.findByRole("dialog", { name: "编辑交易" }))
  fireEvent.change(editor.getByLabelText("备注"), { target: { value: "上笔草稿" } })
  fireEvent.click(editor.getByText("保存"))
  await editor.findByText(/服务端修订/)
  expect(editor.getByDisplayValue("上笔草稿")).toBeTruthy()
  fireEvent.click(editor.getByRole("button", { name: "关闭" }))
  fireEvent.click(await screen.findByText("放弃修改"))
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑交易" })).toBeNull())
  expect(screen.getByDisplayValue("下一笔草稿")).toBeTruthy()
  fireEvent.click(button("改这笔"))
  expect(screen.getByDisplayValue("服务端修订")).toBeTruthy()
  expect(versions).toEqual([version])
})
