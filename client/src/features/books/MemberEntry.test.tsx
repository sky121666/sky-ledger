// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { setOfflineState } from "@/platform/bridge"
import type { Account } from "@/types/api"
import { MemberEntry } from "./MemberEntry"

const card: Account = {
  id: 1, type: "bank", name: "FamilyCard", icon: "", initial_balance_cents: 0, balance_cents: 0,
  credit_limit_cents: 0, note: "", is_archived: false, sort_order: 0,
}
const wallet = { ...card, id: 2, name: "现金" }
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })

function open(accounts = [card], { blank = false, loseResponse = false } = {}) {
  const writes: { body: unknown; key: string | null }[] = []
  const saved = vi.fn()
  const close = vi.fn()
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/v1/categories?type=")) return Response.json({ items: [{ id: 8, name: "餐饮" }] })
    if (url !== "/api/v1/transactions" || init.method !== "POST") throw Error(url)
    const body = JSON.parse(String(init.body))
    writes.push({ body, key: new Headers(init.headers).get("Idempotency-Key") })
    if (loseResponse && writes.length === 1) throw new TypeError("disconnected")
    return Response.json({ ...body, id: 1 }, { status: 201 })
  })
  render(<QueryClientProvider client={client}>
    <ConfirmProvider><MemberEntry accounts={accounts} saved={saved} close={close} /></ConfirmProvider>
  </QueryClientProvider>)
  const amount = screen.getByLabelText<HTMLInputElement>("金额（元）")
  if (!blank) fireEvent.change(amount, { target: { value: "12.34" } })
  return { writes, saved, close, amount }
}

beforeEach(({ onTestFinished }) => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const prior = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  onTestFinished(() => {
    if (prior) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", prior)
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  setOfflineState(false)
  vi.unstubAllGlobals()
})

it("空白表单直接关闭，不询问也不写入", () => {
  const { close, writes } = open([card], { blank: true })
  fireEvent.click(button("关闭"))
  expect(close).toHaveBeenCalledOnce()
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(writes).toEqual([])
})

it("取消关闭不将成员草稿写入浏览器存储，清空内容后可直接关闭", ({ onTestFinished }) => {
  const { close, amount } = open([card], { blank: true })
  const store = vi.spyOn(Storage.prototype, "setItem")
  onTestFinished(() => store.mockRestore())
  fireEvent.change(amount, { target: { value: "12.34" } })
  fireEvent.click(button("关闭"))
  fireEvent.click(button("继续编辑"))
  expect(close).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: "" } })
  fireEvent.click(button("关闭"))
  expect(close).toHaveBeenCalledOnce()
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(store).not.toHaveBeenCalled()
})

it("点关闭后继续编辑保留原表单，切换类型仍可保存一次，保存中禁止关闭", async () => {
  const { amount, close, saved, writes } = open()
  fireEvent.change(screen.getByLabelText("备注"), { target: { value: "聚餐" } })
  fireEvent.click(button("关闭"))
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(button("继续编辑"))
  expect(screen.getByLabelText("金额（元）")).toBe(amount)
  expect(amount.value).toBe("12.34")
  fireEvent.click(button("收入"))
  expect(screen.getByLabelText<HTMLInputElement>("备注").value).toBe("聚餐")
  expect(writes).toEqual([])
  fireEvent.click(button("保存"))
  expect(button("保存").disabled).toBe(true)
  fireEvent.click(button("关闭"))
  expect(screen.queryByRole("alertdialog")).toBeNull()
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(close).not.toHaveBeenCalled()
  expect(writes).toMatchObject([{ body: { type: "income", amount_cents: 1234, remark: "聚餐" } }])
})

it.each(["金额", "备注", "类型", "账户", "分类", "日期"])("仅改%s也需明确丢弃草稿才关闭", async field => {
  const { close, writes } = open([card, wallet], { blank: true })
  if (field === "金额" || field === "备注") {
    fireEvent.change(screen.getByLabelText(field === "金额" ? "金额（元）" : "备注"), { target: { value: "1" } })
  } else if (field === "类型") {
    fireEvent.click(button("收入"))
  } else if (field === "日期") {
    const day = button("日期").textContent?.endsWith("-01") ? "2" : "1"
    fireEvent.click(button("日期"))
    fireEvent.click(screen.getByText(day))
  } else {
    const select = screen.getByRole<HTMLButtonElement>("combobox", { name: field })
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.keyDown(select, { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: field === "账户" ? "现金" : "餐饮" }))
  }
  fireEvent.click(button("关闭"))
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(button("丢弃草稿"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes).toEqual([])
})

it("收入从 0 改成 0.01 就清除过期校验，保存为 1 分", async () => {
  const { amount, writes, saved } = open([card], { blank: true })
  fireEvent.click(button("收入"))
  fireEvent.change(amount, { target: { value: "0" } })
  fireEvent.click(button("保存"))
  expect((await screen.findByRole("alert")).textContent).toContain("金额必须大于零")
  fireEvent.change(amount, { target: { value: "0.01" } })
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.click(button("保存"))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(writes).toMatchObject([{ body: { type: "income", amount_cents: 1 } }])
})

it("仅有一个可用账户时提示转账条件，禁止空转入账户提交，切回支出保留金额", async () => {
  const { writes, amount, saved } = open()
  fireEvent.click(button("转账"))
  expect(screen.queryByRole("combobox", { name: "转入账户" })).toBeNull()
  expect(screen.getByText(/转账.*两个.*账户/)).toBeTruthy()
  expect(button("保存").disabled).toBe(true)
  fireEvent.submit(amount.form!)
  expect(screen.queryByRole("alert")).toBeNull()
  expect(writes).toEqual([])
  fireEvent.click(button("收入"))
  fireEvent.click(button("支出"))
  expect(screen.queryByText(/转账.*两个.*账户/)).toBeNull()
  expect(amount.value).toBe("12.34")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(writes).toMatchObject([{ body: { type: "expense", amount_cents: 1234, account_id: 1, to_account_id: null } }])
})

it("多个账户时切换类型立即清除转入账户错误，仍可保存收入", async () => {
  const { saved, writes } = open([card, wallet])
  fireEvent.click(button("转账"))
  expect(screen.getByRole("combobox", { name: "转入账户" })).toBeTruthy()
  fireEvent.click(button("保存"))
  expect((await screen.findByRole("alert")).textContent).toContain("转入账户")
  fireEvent.click(button("收入"))
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.click(button("保存"))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(writes).toMatchObject([{ body: { type: "income", amount_cents: 1234, to_account_id: null } }])
})

it("补选转入账户后移除错误，转账只允许提交不同的两个账户", async () => {
  const { saved, writes } = open([card, wallet])
  fireEvent.click(button("转账"))
  fireEvent.click(button("保存"))
  await screen.findByRole("alert")
  fireEvent.keyDown(screen.getByRole("combobox", { name: "转入账户" }), { key: "Enter" })
  expect((await screen.findAllByRole("option")).map(el => el.textContent)).toEqual(["现金"])
  fireEvent.click(screen.getByRole("option", { name: "现金" }))
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.click(button("保存"))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(writes).toMatchObject([{ body: { type: "transfer", account_id: 1, to_account_id: 2, amount_cents: 1234 } }])
})

it("保存和断网重试留在滚动区域外，取消关闭后保留提示、原交易和幂等键", async () => {
  const { saved, writes, amount, close } = open([card], { loseResponse: true })
  const save = button("保存")
  expect(save.closest(".overflow-y-auto")).toBeNull()
  expect(save.form).toBe(amount.form)
  fireEvent.click(save)
  expect((await screen.findByRole("alert")).textContent).toContain("尚未确认是否入账")
  fireEvent.click(button("关闭"))
  expect(close).not.toHaveBeenCalled()
  expect(screen.getByRole("alertdialog").textContent).toMatch(/可能已入账.*核对流水.*再记/)
  fireEvent.click(button("保留草稿"))
  fireEvent.change(amount, { target: { value: "99" } })
  expect(amount.value).toBe("12.34")
  expect(screen.getByRole("alert").textContent).toContain("尚未确认是否入账")
  expect(writes).toHaveLength(1)
  const retry = button("按原内容重试")
  expect(retry.closest(".overflow-y-auto")).toBeNull()
  expect(retry.form).toBe(amount.form)
  fireEvent.click(retry)
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(writes[0].key).toBeTruthy()
  expect(writes).toEqual([writes[0], writes[0]])
  expect(close).not.toHaveBeenCalled()
})

it("断网后按 Escape 同样需确认丢弃，关闭不重复提交", async () => {
  const { close, saved, writes } = open([card], { loseResponse: true })
  fireEvent.click(button("保存"))
  await screen.findByRole("alert")
  fireEvent.keyDown(document, { key: "Escape" })
  expect(close).not.toHaveBeenCalled()
  expect(screen.getByRole("alertdialog").textContent).toContain("可能已入账")
  fireEvent.click(button("丢弃草稿"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(saved).not.toHaveBeenCalled()
  expect(writes).toHaveLength(1)
})
