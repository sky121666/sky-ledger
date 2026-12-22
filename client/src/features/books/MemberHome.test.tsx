// @vitest-environment jsdom
import { Capacitor } from "@capacitor/core"
import { QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { forgetPrincipal, verifyPrincipal } from "@/platform/bookSession"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { MemberHome } from "./MemberHome"

const book = { id: "c".repeat(32), name: "家庭", kind: "family", role: "editor" } as const
const status = { authenticated: true, user: { id: 2, display_name: "成员" }, book }
const card = { id: 1, name: "家庭卡", is_archived: false }
const cash = { id: 2, name: "现金", is_archived: false }
const bank = { id: 3, name: "银行卡", is_archived: false }
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })
const select = (name: string) => screen.getByRole<HTMLButtonElement>("combobox", { name })

async function choose(field: string, name: string) {
  fireEvent.keyDown(select(field), { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name }))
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
  verifyPrincipal(status.user.id, book, true)
  setActiveSyncUser(status.user.id)
  client.setQueryData(["status"], status)
})

afterEach(() => {
  cleanup()
  client.clear()
  setOfflineState(false)
  forgetPrincipal()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(items = [card], loseResponse = false) {
  const writes: { body: unknown; key: string | null }[] = []
  const source = { items }
  client.setQueryData(["accounts"], { items })
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/v1/accounts") return Response.json(source)
    if (url === "/api/v1/auth/status") return Response.json(status)
    if (url === "/api/v1/transactions" && init.method === "POST") {
      const body = JSON.parse(String(init.body))
      writes.push({ body, key: new Headers(init.headers).get("Idempotency-Key") })
      if (loseResponse && writes.length === 1) throw new TypeError("disconnected")
      if (!source.items.some(a => a.id === body.account_id && !a.is_archived)) {
        return Response.json({ error: { code: "409", message: "账户已不可用" } }, { status: 409 })
      }
      return Response.json({ ...body, id: 1 }, { status: 201 })
    }
    return Response.json({ items: [] })
  })
  render(<QueryClientProvider client={client}>
    <ConfirmProvider><MemberHome user={status.user.id} verified /></ConfirmProvider>
  </QueryClientProvider>)
  const refresh = async (rows: typeof items) => {
    source.items = rows
    await act(async () => { await client.invalidateQueries({ queryKey: ["accounts"] }) })
  }
  return { writes, source, refresh }
}

function edit() {
  fireEvent.click(button("记一笔"))
  const amount = screen.getByLabelText<HTMLInputElement>("金额（元）")
  fireEvent.change(amount, { target: { value: "12.34" } })
  fireEvent.change(screen.getByLabelText("备注"), { target: { value: "聚餐草稿" } })
  return amount
}

it("没有可用账户时不能新开表单", () => {
  mount([])
  expect(button("记一笔").disabled).toBe(true)
  expect(screen.queryByRole("dialog")).toBeNull()
})

it.each([{ rows: [] }, { rows: [{ ...card, is_archived: true }] }])("账户返回 $rows 仍能编辑，恢复后需重选新账户", async ({ rows }) => {
  const { writes, source, refresh } = mount()
  const store = vi.spyOn(Storage.prototype, "setItem")
  const amount = edit()
  await refresh(rows)
  await screen.findByText("请联系账本所有者添加账户。")
  expect(amount.isConnected).toBe(true)
  expect(screen.getByText(/暂无可用账户/)).toBeTruthy()
  expect(screen.getByLabelText("金额（元）")).toBe(amount)
  expect(select("账户").disabled).toBe(true)
  expect(button("保存").disabled).toBe(true)
  fireEvent.submit(amount.form!)
  fireEvent.click(button("关闭"))
  fireEvent.click(button("继续编辑"))
  expect(screen.getByLabelText<HTMLInputElement>("备注").value).toBe("聚餐草稿")
  expect(amount.value).toBe("12.34")
  expect(store).not.toHaveBeenCalled()
  source.items = [cash]
  fireEvent.click(button("刷新账户"))
  await screen.findByText(/请重新选择账户/)
  expect(select("账户").textContent).toContain("请选择")
  expect(button("保存").disabled).toBe(true)
  fireEvent.submit(amount.form!)
  expect(writes).toEqual([])
  await choose("账户", "现金")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(writes).toMatchObject([{ body: { amount_cents: 1234, account_id: 2, remark: "聚餐草稿" } }])
})

it("转入账户失效时仍有两个可用账户，重选前不得提交", async () => {
  const { writes, refresh } = mount([card, cash, bank])
  const amount = edit()
  fireEvent.click(button("转账"))
  await choose("转入账户", "现金")
  await refresh([card, bank])
  await screen.findByText(/请重新选择转入账户/)
  expect(button("保存").disabled).toBe(true)
  expect(select("转入账户").textContent).toContain("请选择")
  fireEvent.submit(amount.form!)
  expect(writes).toEqual([])
  await choose("转入账户", "银行卡")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(writes).toMatchObject([{ body: { type: "transfer", account_id: 1, to_account_id: 3 } }]))
})

it("账户刷新先于界面更新，同一轮提交也不能写入已归档账户", async () => {
  const { writes } = mount()
  const amount = edit()
  act(() => {
    client.setQueryData(["accounts"], { items: [{ ...card, is_archived: true }] })
    fireEvent.submit(amount.form!)
  })
  expect(writes).toEqual([])
  await screen.findByText(/暂无可用账户/)
  expect(amount.value).toBe("12.34")
})

it("缓存未过期但服务端已拒绝入账，主动刷新账户并保留可编辑草稿", async () => {
  const { writes, source } = mount()
  const amount = edit()
  source.items = []
  fireEvent.click(button("保存"))
  await screen.findByText(/暂无可用账户/)
  expect(writes).toHaveLength(1)
  expect(amount.closest("[inert]")).toBeNull()
  expect(screen.queryByText("按原内容重试")).toBeNull()
  expect(amount.value).toBe("12.34")
  expect(button("保存").disabled).toBe(true)
})

it("断网待核对时不能换账户重试，原账户恢复后只重放原请求和幂等键", async () => {
  const { writes, refresh } = mount([card], true)
  const amount = edit()
  fireEvent.click(button("保存"))
  await screen.findByText(/尚未确认是否入账/)
  await refresh([cash])
  await screen.findByText(/原账户.*核对流水/)
  expect(button("按原内容重试").disabled).toBe(true)
  expect(amount.closest("[inert]")).toBeTruthy()
  fireEvent.submit(amount.form!)
  fireEvent.click(button("关闭"))
  fireEvent.click(button("保留草稿"))
  expect(writes).toHaveLength(1)
  await refresh([cash, card])
  await waitFor(() => expect(button("按原内容重试").disabled).toBe(false))
  fireEvent.click(button("按原内容重试"))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(writes[0].key).toBeTruthy()
  expect(writes).toEqual([writes[0], writes[0]])
})

it.each([
  { reason: "降级只读", next: { ...status, book: { ...book, role: "viewer" } }, text: /你有只读权限/ },
  { reason: "退出登录", next: { authenticated: false, user: null }, text: /正在确认家庭账本权限/ },
])("$reason 后销毁表单，重新验证也不能自动重开旧草稿", async ({ next, text }) => {
  const { writes } = mount()
  edit()
  client.setQueryData(["status"], next)
  await screen.findByText(text)
  expect(screen.queryByRole("dialog")).toBeNull()
  client.setQueryData(["status"], status)
  await screen.findByText(/可联网新增交易/)
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.click(button("记一笔"))
  expect(screen.getByLabelText<HTMLInputElement>("备注").value).toBe("")
  expect(screen.getByLabelText<HTMLInputElement>("金额（元）").value).toBe("")
  expect(writes).toEqual([])
})

it("iOS 家庭页可滚动区域始于安全区下方，弹窗关闭不改变流水滚动位置", async () => {
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios")
  mount()
  const main = screen.getByRole("main")
  expect(main.classList.contains("fixed")).toBe(true)
  expect(main.classList.contains("top-[env(safe-area-inset-top)]")).toBe(true)
  expect(main.classList.contains("overflow-y-auto")).toBe(true)
  main.scrollTop = 82
  for (let i = 0; i < 2; i++) {
    const amount = edit()
    act(() => amount.focus())
    expect(main.contains(button("保存"))).toBe(false)
    fireEvent.click(button("关闭"))
    fireEvent.click(button("丢弃草稿"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(main.scrollTop).toBe(82)
  }
})
