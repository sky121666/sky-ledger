// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults, todayISO } from "@/core"
import * as bridge from "@/platform/bridge"
import * as session from "@/platform/bookSession"
import * as sync from "@/platform/syncQueue"
import {
  AiInboxPanel, buildIntentUrl, clearFailedAiInboxItems, commitAiInboxItem, enqueueAiReceipts, enqueueAiText,
  parseSmartIntent, predictSmartChips, removeAiInboxItem, useAiInbox,
} from "./index"

const parse = (input: string) => parseSmartIntent(input, "2026-06-01")
const draft = {
  type: "expense", amount_cents: 50000, occurred_on: "2026-06-01", remark: "聚餐 500",
  suggested_category_id: 3, suggested_account_id: 7, suggested_tags: ["聚餐"],
}
const png = new File(["secret-image"], "票据.png", { type: "image/png" })
const key = (user: number) => "sky_ai_inbox_v1:" + session.bookScope(session.server(), user)
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  localStorage.clear()
})
it("区分借出借入，金额按分编码", () => {
  for (const text of ["借给小王 ￥88.08", "借小王88.08"]) {
    expect(parse(text)).toMatchObject({ kind: "lending", direction: "lent", counterparty: "小王", amountCents: 8808 })
  }
  for (const text of ["小林借我300", "跟小林借了300", "向小林借入 300"]) {
    const intent = parse(text)!
    expect(intent).toMatchObject({ direction: "borrowed", counterparty: "小林" })
    expect(buildIntentUrl(intent)).not.toContain("note=")
    expect(buildIntentUrl(intent)).toContain("amount_cents=30000")
  }
})
it("分期向上取整，避免把期数当作总价", () => {
  const intent = parse("分3期 买手机 100元")!
  expect(intent).toMatchObject({ kind: "installment", name: "手机", totalCents: 10000, periods: 3, installmentCents: 3334 })
  expect(buildIntentUrl(intent)).not.toContain("note=")
  expect(buildIntentUrl(intent)).toContain("total_cents=10000&periods=3&installment_cents=3334")
  for (const raw of ["分3期", "分61期 100", "分1期 100"]) expect(parse(raw)?.kind).not.toBe("installment")
})
it("药品取闰月月末，普通入库数量和日期不计价", () => {
  const intent = parse("布洛芬 2盒 2028-02到期 ￥19.90")!
  expect(intent).toMatchObject({ kind: "inventory", name: "布洛芬", isMedicine: true, qty: 2, unit: "盒", expiresOn: "2028-02-29", expenseCents: 1990 })
  const params = new URLSearchParams(buildIntentUrl(intent)!.split("?")[1])
  expect(params.has("note")).toBe(false)
  expect(predictSmartChips(intent, true).map(c => c.label)).toEqual(["药箱 · 2盒", "记支出 ••••"])
  expect(Object.fromEntries(params)).toMatchObject({ intent: "create", is_medicine: "1", category: "常备药", expense_cents: "1990" })
  expect(parse("补货 牛奶 3瓶 2027年3月9日")).toMatchObject({ name: "牛奶", isMedicine: false, qty: 3, expiresOn: "2027-03-09", expenseCents: 0 })
  expect(parse("阿莫西林")).toMatchObject({ qty: 1, unit: "盒" })
})

it("AA、报销和普通收支保留快记，隐私预览遮蔽金额", () => {
  expect(parse("AA 聚餐 38")).toMatchObject({ kind: "aa_expense", tag: "AA" })
  expect(parse("出差垫付 38")).toMatchObject({ tag: "待报销" })
  expect(parse("工资 18500")).toMatchObject({ kind: "transaction", income: true, amountCents: 1850000 })
  expect(parse("  午餐 38  ")).toMatchObject({ income: false, raw: "午餐 38" })
  for (const raw of ["AA 38", "工资 38", "借给小林38", "手机 38 分3期", "布洛芬38元"]) {
    const labels = predictSmartChips(parse(raw), true).map(c => c.label)
    expect(labels).toHaveLength(2)
    const chips = labels.join(" ")
    if (raw.includes("分3期")) expect(chips).toBe("分期 3 期 · 约 ••••/期 ••••")
    expect(chips).toContain("••••")
    expect(chips).not.toContain("38")
  }
})

it("多图串行，标示相邻日重复与大额，不保留原图和可见金额", async () => {
  client.setQueryData(["transactions?page=1"], { items: [{ amount_cents: 50000, occurred_on: "2026-05-31" }] })
  let finish!: () => void
  const pause = new Promise<void>(resolve => { finish = resolve })
  const api = vi.spyOn(bridge, "api").mockImplementationOnce(async () => {
    await pause
    return { source: "ai", draft }
  }).mockResolvedValue({ source: "local", draft })
  enqueueAiReceipts(11, [png, png], "  提示  ")
  const { result } = renderHook(() => useAiInbox(11))
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
  expect(result.current.items.map(i => i.status)).toEqual(["running", "queued"])
  expect(api).toHaveBeenCalledWith("ai/quick-entry", "POST", { text: "提示", image_base64: btoa("secret-image"), mime_type: "image/png" })
  finish()
  await waitFor(() => expect(result.current.readyCount).toBe(2))
  expect(result.current.items[0].risks).toEqual(["duplicate", "large"])
  expect(result.current.items[1].risks).toContain("local_fallback")
  expect(localStorage.getItem(key(11))).not.toContain(btoa("secret-image"))
  const review = vi.fn()
  render(<AppContext.Provider value={{ user: 11, prefs: { ...defaults, hide_amounts: true }, update: vi.fn(), quick: vi.fn() }}>
    <AiInboxPanel user={11} onReview={review} />
  </AppContext.Provider>)
  expect(screen.getAllByText("••••")).toHaveLength(2)
  expect(screen.getAllByText("疑似重复")).toHaveLength(2)
  expect(screen.getAllByText("大额")).toHaveLength(2)
  expect(screen.queryByText("本地兜底")).toBeNull()
  expect(screen.queryByText(/500/)).toBeNull()
  fireEvent.click(screen.getAllByText("微调")[0])
  expect(review).toHaveBeenCalledWith(result.current.items[0])
  fireEvent.click(screen.getAllByLabelText("忽略待确认项")[0])
  expect(result.current.readyCount).toBe(1)
})

it("一键仅保存无风险项，跳过归档与借贷账户，复用幂等键", async () => {
  client.setQueryData(["accounts"], { items: [{ id: 7, is_archived: true }, { id: 2, type: "loan" }, { id: 3, type: "bank" }] })
  const api = vi.spyOn(bridge, "api").mockImplementation(async (_, __, body) => ({
    source: "ai", draft: { ...draft, amount_cents: Number((body as { text: string }).text) },
  }))
  const save = vi.spyOn(sync, "saveTransactionOfflineAware").mockResolvedValue({})
  for (const text of ["900", "800", "50000"]) enqueueAiText(12, text)
  const { result } = renderHook(() => useAiInbox(12))
  await waitFor(() => expect(result.current.readyCount).toBe(3))
  const ids = result.current.cleanReadyIds
  render(<AiInboxPanel user={12} onReview={vi.fn()} />)
  fireEvent.click(screen.getByText("一键入账 2 笔无风险草稿"))
  await waitFor(() => expect(result.current.readyCount).toBe(1))
  expect(api).toHaveBeenCalledTimes(3)
  expect(save.mock.calls.map(([args]) => args.clientKey)).toEqual(ids)
  expect(save.mock.calls[0][0].body).toMatchObject({ account_id: 3, tags: ["聚餐"], use_category_rules: true })
  expect(result.current.items[0].risks).toContain("large")
})

it("无建议账户时标记风险，无可用账户时保留草稿", async () => {
  client.setQueryData(["accounts"], { items: [{ id: 1 }, { id: 2 }] })
  vi.spyOn(bridge, "api").mockResolvedValue({ source: "ai", draft: { ...draft, suggested_account_id: null } })
  enqueueAiText(13, "聚餐")
  const { result } = renderHook(() => useAiInbox(13))
  await waitFor(() => expect(result.current.readyCount).toBe(1))
  expect(result.current.items[0].risks).toContain("account_missing")
  client.setQueryData(["accounts"], { items: [] })
  await expect(commitAiInboxItem(13, result.current.items[0].id)).rejects.toThrow("没有可用账户")
  expect(result.current.readyCount).toBe(1)
})

it("收件箱精简摘要，点击主体微调时保留完整备注", async () => {
  const review = vi.fn()
  const transfer = { ...draft, type: "transfer", occurred_on: todayISO(), suggested_account_id: null }
  client.setQueryData(["accounts"], { items: [{ id: 1 }, { id: 2 }] })
  vi.spyOn(bridge, "api").mockResolvedValue({ source: "local", draft: transfer })
  enqueueAiText(20, "聚餐 500")
  const { container } = render(<AiInboxPanel user={20} onReview={review} />)
  fireEvent.click(await screen.findByText("聚餐"))
  expect(review).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ remark: "聚餐 500" }) }))
  expect(screen.getByText("待确认转入账户")).toBeTruthy()
  expect(container.textContent).not.toMatch(/待选账户|本地兜底|默认账户|聚餐 500/)
  expect(container.textContent).not.toContain(transfer.occurred_on)
})

it("切换用户和账本隔离结果，禁用成员入队", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ source: "ai", draft })
  enqueueAiText(14, "聚餐")
  const { result, rerender } = renderHook((user: number) => useAiInbox(user), { initialProps: 14 })
  await waitFor(() => expect(result.current.readyCount).toBe(1))
  rerender(15)
  expect(result.current.items).toHaveLength(0)
  vi.spyOn(session, "bookScope").mockReturnValue("another-book")
  rerender(14)
  expect(result.current.items).toHaveLength(0)
  vi.spyOn(session, "isBookMember").mockReturnValue(true)
  expect(enqueueAiText(14, "成员")).toBe(false)
})

it("会话更新后丢弃迟到结果，刷新时提示重新选图", async () => {
  let finish!: () => void
  const pause = new Promise<void>(resolve => { finish = resolve })
  const api = vi.spyOn(bridge, "api").mockImplementation(async () => {
    await pause
    return { draft, source: "ai" }
  })
  enqueueAiReceipts(16, [png])
  await waitFor(() => expect(api).toHaveBeenCalledOnce())
  vi.spyOn(session, "sessionVersion").mockReturnValue(99)
  finish()
  await pause
  const { result } = renderHook(() => useAiInbox(16))
  expect(result.current.items[0]).toMatchObject({ status: "failed", message: "页面已刷新，请重新选择图片" })
  act(() => clearFailedAiInboxItems(16))
  expect(result.current.items).toHaveLength(0)
})

it("无效草稿标失败，可忽略", async () => {
  vi.spyOn(bridge, "api").mockResolvedValue({ draft: { amount_cents: -1 }, message: "请换图" })
  enqueueAiText(17, "无金额")
  const { result } = renderHook(() => useAiInbox(17))
  await waitFor(() => expect(result.current.failedCount).toBe(1))
  act(() => removeAiInboxItem(17, result.current.items[0].id))
  expect(result.current.items).toHaveLength(0)
})

it("已删除与相差两天的同额流水不拦截，重复点击只保存一次", async () => {
  client.setQueryData(["transactions?page=2"], { items: [
    { amount_cents: 3200, occurred_on: "2026-06-01", deleted_at: "2026-06-02" },
    { amount_cents: 3200, occurred_on: "2026-06-03" },
  ] })
  client.setQueryData(["accounts"], { items: [{ id: 1 }, { id: 7 }] })
  vi.spyOn(bridge, "api").mockResolvedValue({ source: "ai", draft: { ...draft, amount_cents: 3200 } })
  const save = vi.spyOn(sync, "saveTransactionOfflineAware").mockResolvedValue("已存本机")
  enqueueAiText(18, "午饭 32")
  const { result } = renderHook(() => useAiInbox(18))
  await waitFor(() => expect(result.current.cleanReadyIds).toHaveLength(1))
  const id = result.current.cleanReadyIds[0]
  await act(async () => { await Promise.all([commitAiInboxItem(18, id), commitAiInboxItem(18, id)]) })
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.calls[0][0].body.account_id).toBe(7)
  expect(result.current.items).toHaveLength(0)
})

it("超过容量时不挤掉待确认项", () => {
  localStorage.setItem(key(19), JSON.stringify(Array.from({ length: 25 }, (_, i) => ({
    id: String(i), text: "", draft, status: "ready", risks: ["large"],
  }))))
  expect(enqueueAiReceipts(19, [png])).toBe(false)
  const { result } = renderHook(() => useAiInbox(19))
  expect(result.current.readyCount).toBe(25)
  expect(result.current.items.at(-1)?.id).toBe("24")
})
