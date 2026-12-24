// @vitest-environment jsdom
import { expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { todayISO } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import * as queue from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { button, fetchMock, fill, mount, remove, sample, transaction, version, writes } from "@/test/quickEntry"

it("首笔保存并继续只消费一次支付通知，下一笔仅沿用可见的账户和分类", async () => {
  const { close, onSaved } = mount()
  expect(button("收起标签与统计").getAttribute("aria-expanded")).toBe("true")
  fireEvent.click(button("现金"))
  fireEvent.click(button("交通"))
  fireEvent.click(button("保存并继续"))
  expect(await screen.findByText("已记录 ¥18.50")).toBeTruthy()
  expect(screen.getByText("已同步 · 现金")).toBeTruthy()
  expect(onSaved).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("")
  for (const name of ["现金", "交通", "今天"]) expect(button(name).getAttribute("aria-pressed")).toBe("true")
  expect(screen.queryByRole("switch")).toBeNull()
  fireEvent.click(button("标签与统计选项"))
  expect(button("#报销").getAttribute("aria-pressed")).toBe("false")
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false")
  fill("金额（元）", "42")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(onSaved).toHaveBeenCalledOnce()
  const [first, second] = writes()
  expect(first.body).toMatchObject(sample)
  expect(second.body).toMatchObject({ amount_cents: 4200, remark: "", tags: [], occurred_on: todayISO(),
    exclude_from_stats: false, account_id: 2, category_id: 4 })
  expect(first.headers.get("Idempotency-Key")).not.toBe(second.headers.get("Idempotency-Key"))
})

it("普通保存避免连续提交，消费一次通知，回执可按完整交易编辑", async () => {
  const { onSaved, editTransaction } = mount()
  const form = screen.getByLabelText("金额（元）").closest("form")!
  fireEvent.submit(form)
  fireEvent.submit(form)
  fireEvent.click(button("保存并继续"))
  fireEvent.click(await screen.findByText("改这笔"))
  expect(writes()).toHaveLength(1)
  expect(onSaved).toHaveBeenCalledOnce()
  expect(editTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 42, updated_at: version, amount_cents: 1850, category_id: 3 }))
})

it("保存失败保留原字段与原幂等键，成功重试才消费通知", async () => {
  stubOfflineDatabase().failNext = "abort"
  setOfflineState(true)
  const save = vi.spyOn(queue, "saveTransactionOfflineAware")
  const { close, onSaved } = mount()
  fireEvent.click(button("保存并继续"))
  expect((await screen.findByRole("alert")).textContent).toContain("无法保存")
  expect(onSaved).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("18.50")
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("咖啡")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(save.mock.calls[0][0].body).toMatchObject(sample)
  expect(save.mock.calls[0][0]).toEqual(save.mock.calls[1][0])
  expect(queue.getSyncStatus().pendingCount).toBe(1)
})

it("纠正上一笔使用原版本，不会覆盖下一笔已输入的字段", async () => {
  const { onSaved } = mount()
  fireEvent.click(button("保存并继续"))
  const correct = await screen.findByText("改这笔")
  fill("金额（元）", "22")
  fill("备注", "下笔")
  fireEvent.click(correct)
  const editor = within(await screen.findByRole("dialog", { name: "编辑交易" }))
  fireEvent.change(editor.getByLabelText("金额（元）"), { target: { value: "16.60" } })
  expect(editor.queryByText("保存并继续")).toBeNull()
  fireEvent.click(editor.getByText("保存"))
  await screen.findByText("已记录 ¥16.60")
  expect(screen.queryByText("撤销")).toBeNull()
  expect(writes()[1].headers.get("If-Unmodified-Since")).toBe(version)
  expect(writes()[1].url).toMatch(/transactions\/42$/)
  expect(onSaved).toHaveBeenCalledOnce()
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("22")
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("下笔")
})

it.each([null, 8])("编辑原未分类交易或关联退款不附加默认分类，refund_of_id=%s", async (refund) => {
  const { close } = mount({ ...transaction, type: refund ? "income" : "expense", refund_of_id: refund })
  if (!refund) expect(button("餐饮").getAttribute("aria-pressed")).toBe("false")
  fill("备注", "核对完成")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes()[0].body).toMatchObject({ remark: "核对完成", category_id: null, ...(refund ? { refund_of_id: refund } : {}) })
  expect(screen.queryByText("撤销")).toBeNull()
})

it("撤销仅发一次，携带服务端返回的版本", async () => {
  mount()
  fireEvent.click(button("保存"))
  const undo = await screen.findByRole("button", { name: "撤销" })
  fireEvent.click(undo)
  fireEvent.click(undo)
  await screen.findByText("已撤销这笔记账")
  const deletes = fetchMock.mock.calls.filter(([, init]) => init.method === "DELETE")
  expect(deletes).toHaveLength(1)
  expect(deletes[0][0]).toMatch(/transactions\/42$/)
  expect(new Headers(deletes[0][1].headers).get("If-Unmodified-Since")).toBe(version)
})

it("撤销遇到版本冲突明确报错，不降级强制删除", async () => {
  remove.mockResolvedValueOnce(Response.json({ error: { message: "交易已变化" } }, { status: 409 }))
  mount()
  fireEvent.click(button("保存"))
  fireEvent.click(await screen.findByText("撤销"))
  await screen.findByText("撤销失败，交易已变化")
  expect(remove).toHaveBeenCalledOnce()
  expect(screen.queryByText("已撤销这笔记账")).toBeNull()
})

it.each([true, false])("离线仅凭原 client_key 编辑，失效提示刷新，不使用旧负 ID，pending=%s", async (pending) => {
  stubOfflineDatabase()
  setOfflineState(true)
  const { editTransaction } = mount(sample, true)
  fireEvent.click(button("保存"))
  expect(await screen.findByText("已存本机 · 储蓄卡")).toBeTruthy()
  expect(document.body.textContent).not.toContain("18.50")
  expect(screen.queryByText("撤销")).toBeNull()
  const [original] = queue.getSyncStatus().items
  expect(original.temp_id).toBeLessThan(0)
  await act(async () => {
    await queue.enqueueOutboxCreate(1, "unrelated", original.payload!, original.meta)
    if (!pending) await queue.enqueueOutboxDelete(1, original.temp_id!)
  })
  fireEvent.click(button("改这笔"))
  if (pending) {
    await screen.findByRole("dialog", { name: "编辑交易" })
    expect(editTransaction).toHaveBeenCalledWith(expect.objectContaining({
      id: original.temp_id, _pending: true, client_key: original.client_key,
    }))
    fill("金额（元）", "19.40")
    fireEvent.click(button("保存"))
    await waitFor(() => expect(queue.getSyncStatus().items.find((row) => row.temp_id === original.temp_id)?.payload?.amount_cents).toBe(1940))
    expect(queue.getSyncStatus().pendingCount).toBe(2)
  } else {
    await screen.findByText(/记录状态已变化/)
    expect(editTransaction).not.toHaveBeenCalled()
  }
  expect(queue.getSyncStatus().items.find((row) => row.client_key === "unrelated")?.payload?.amount_cents).toBe(1850)
})

it("退出后清除回执里的账目信息与纠错操作", async () => {
  mount()
  fireEvent.click(button("保存"))
  await screen.findByText("已记录 ¥18.50")
  act(() => { setActiveSyncUser(0); queue.clearSyncMemory() })
  expect(screen.queryByText("改这笔")).toBeNull()
  expect(document.body.textContent).not.toContain("18.50")
})

it("编辑时使用统一删除确认，等待确认期间禁止保存，取消后保留输入", async () => {
  const { close } = mount(transaction)
  fill("备注", "保留这段文字")
  const submit = button("保存") as HTMLButtonElement
  fireEvent.click(button("删除交易"))
  const dialog = within(await screen.findByRole("alertdialog"))
  expect(submit.disabled).toBe(true)
  expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/transactions/42/delete-preview"))).toBe(true)
  fireEvent.click(dialog.getByText("取消"))
  await waitFor(() => expect(submit.disabled).toBe(false))
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("保留这段文字")
  expect(remove).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})

it.each([
  { updated_at: " " },
  { updated_at: "2026-12-19T07:25:00Z" },
  { client_key: "different-entry" },
  { refund_of_id: 3 },
])("新建回包版本缺失、已经改过、幂等键不同或属于退款时不给删除式撤销 %j", async (patch) => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...transaction, ...patch }))
  mount()
  fireEvent.click(button("保存"))
  await screen.findByText("已记录 ¥18.50")
  expect(screen.queryByText("撤销")).toBeNull()
})

it("撤销遇到断网不排队删除，避免联网后误删", async () => {
  stubOfflineDatabase()
  remove.mockRejectedValueOnce(new TypeError("network"))
  mount()
  fireEvent.click(button("保存"))
  fireEvent.click(await screen.findByText("撤销"))
  await screen.findByText("撤销失败，请联网刷新明细核对")
  expect(queue.getSyncStatus().items).toHaveLength(0)
  expect(remove).toHaveBeenCalledOnce()
})

it("连续转账沿用可见的转出和转入账户，回执标出两个账户", async () => {
  mount({ ...sample, type: "transfer", account_id: 1, to_account_id: 2 })
  fireEvent.click(button("保存并继续"))
  expect(await screen.findByText("已同步 · 储蓄卡 → 现金")).toBeTruthy()
  expect(within(screen.getByRole("group", { name: "转出账户" })).getByRole("button", { pressed: true }).textContent).toBe("储蓄卡")
  expect(within(screen.getByRole("group", { name: "转入账户" })).getByRole("button", { pressed: true }).textContent).toBe("现金")
  expect(writes()[0].body).toMatchObject({ account_id: 1, to_account_id: 2, category_id: null })
})
