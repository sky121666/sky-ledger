// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { expect, it, vi } from "vitest"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { button, fetchMock, fill, transaction, version } from "@/test/quickEntry"
import { Ledger } from "./Page"

const original = { ...transaction, amount_cents: 1234, refunded_cents: 234, category_id: 3, category_name: "餐饮" }
const changed = { ...original, remark: "另一台设备", updated_at: "2026-12-18T07:25:01Z", category_id: 7, category_name: "购物" }
const pageKey = ["transactions?month=2026-12&page=1&page_size=30"]
const amount = () => screen.getByLabelText<HTMLInputElement>("金额（元）")
const save = () => button("保存") as HTMLButtonElement
const conflict = "该交易已被其他设备修改，请先同步最新数据"
const tooHigh = "退款/报销金额不能超过原支出剩余金额"

function openLedger() {
  let row = original
  let failRead = false
  let reject = true
  const writes: RequestInit[] = []
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/transactions?")) {
      const page = Number(new URL(url, "http://localhost").searchParams.get("page"))
      return Response.json({ items: [page === 1 ? row : { ...original, id: 8, remark: "次页第一笔" }], page, total: 40 })
    }
    if (url.endsWith("/42/delete-preview")) {
      if (failRead) return Response.json({ error: { message: "暂时无法读取" } }, { status: 503 })
      return Response.json({ transaction: row, refunds: [] })
    }
    if (url.endsWith("/categories?type=expense")) return Response.json({ items: categories })
    if (init.method !== "GET") {
      writes.push(init)
      if (!reject) return Response.json({ ...row, ...JSON.parse(String(init.body)) })
      const edit = init.method === "PUT"
      return Response.json({ error: { message: edit ? conflict : tooHigh } }, { status: edit ? 409 : 400 })
    }
    return fetchMock(url, init)
  })
  const categories = [{ id: 3, name: "餐饮" }, { id: 4, name: "交通" }, { id: 7, name: "购物" }]
  client.setQueryData(["categories?type=expense"], { items: categories })
  client.setQueryData(pageKey, { items: [original], page: 1, total: 40 })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/ledger?month=2026-12"]}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
          <ConfirmProvider><TipProvider><Ledger /></TipProvider></ConfirmProvider>
        </AppContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return {
    writes,
    change: (next: typeof original) => { row = next },
    fail: (value: boolean) => { failRead = value },
    allow: () => { reject = false },
  }
}

function edit() {
  const state = openLedger()
  fireEvent.click(screen.getByText("咖啡"))
  fireEvent.click(button("交通"))
  fill("备注", "我的草稿")
  state.change(changed)
  fireEvent.click(save())
  return state
}

it("旧版本提交被拒后刷新明细，保留草稿，禁止旧表单写入，关闭后重新打开是最新交易", async () => {
  const { writes } = edit()
  expect((await screen.findByRole("alert")).textContent).toContain(conflict)
  await waitFor(() => expect(client.getQueryData(pageKey)).toMatchObject({ items: [changed] }))
  expect(screen.getByDisplayValue("我的草稿")).toBeTruthy()
  expect(button("交通").getAttribute("aria-pressed")).toBe("true")
  expect(save().disabled).toBe(true)
  expect((button("删除交易") as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText("发起退款 / 报销")).toBeNull()
  fill("备注", "仍是我的草稿")
  fireEvent.submit(amount().form!)
  expect(writes).toHaveLength(1)
  expect(new Headers(writes[0].headers).get("If-Unmodified-Since")).toBe(version)
  fireEvent.click(button("关闭"))
  fireEvent.click(await screen.findByRole("button", { name: "放弃修改" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  fireEvent.click(screen.getByText("另一台设备"))
  expect(button("购物").getAttribute("aria-pressed")).toBe("true")
})

it("确认放弃草稿才载入最新版本，载入本身不写，重新编辑提交才带新版本", async () => {
  const { writes, allow } = edit()
  fireEvent.click(await screen.findByRole("button", { name: "刷新交易" }))
  fireEvent.click(await screen.findByText("取消"))
  expect(screen.getByDisplayValue("我的草稿")).toBeTruthy()
  expect(save().disabled).toBe(true)
  fireEvent.click(button("刷新交易"))
  fireEvent.click(await screen.findByText("放弃修改"))
  await screen.findByDisplayValue("另一台设备")
  expect(button("购物").getAttribute("aria-pressed")).toBe("true")
  expect(writes).toHaveLength(1)
  allow()
  fill("备注", "已重新核对")
  fireEvent.click(save())
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(new Headers(writes[1].headers).get("If-Unmodified-Since")).toBe(changed.updated_at)
  expect(JSON.parse(String(writes[1].body))).toMatchObject({ remark: "已重新核对", category_id: 7 })
})

function refund() {
  const state = openLedger()
  fireEvent.click(screen.getByText("咖啡"))
  fireEvent.click(button("发起退款 / 报销"))
  expect(amount().value).toBe("10.00")
  fill("备注", "退款草稿")
  return state
}

it("他端退完后原支出版本未变，仍更新额度、保留草稿并拦截点击和回车", async () => {
  const { change, writes } = refund()
  change({ ...original, refunded_cents: 1234 })
  fireEvent.click(save())
  await screen.findByRole("alert")
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("已全部退款"))
  expect(screen.getByRole("dialog").textContent).not.toContain("可退 ¥10.00")
  expect(screen.getByDisplayValue("退款草稿")).toBeTruthy()
  expect(amount().value).toBe("10.00")
  fill("金额（元）", "0.01")
  expect(save().disabled).toBe(true)
  fireEvent.submit(amount().form!)
  expect(writes).toHaveLength(1)
  expect(client.getQueryData(pageKey)).toMatchObject({ items: [{ refunded_cents: 1234 }] })
})

it("退款刷新读取失败时隐藏旧额度，重试不动草稿，金额改到剩余额度内才允许提交", async () => {
  const { change, fail, writes, allow } = refund()
  change({ ...original, refunded_cents: 934 })
  fail(true)
  fireEvent.click(save())
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("刷新失败"))
  expect(save().disabled).toBe(true)
  expect(screen.getByRole("dialog").textContent).not.toContain("可退 ¥10.00")
  fail(false)
  fireEvent.click(button("刷新额度"))
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("可退 ¥3.00"))
  expect(amount().value).toBe("10.00")
  expect(save().disabled).toBe(true)
  fireEvent.submit(amount().form!)
  expect(writes).toHaveLength(1)
  allow()
  fill("金额（元）", "3")
  fireEvent.click(save())
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(JSON.parse(String(writes[1].body))).toMatchObject({ amount_cents: 300, refund_of_id: 42, remark: "退款草稿" })
  expect(new Headers(writes[1].headers).get("Idempotency-Key")).toBe(new Headers(writes[0].headers).get("Idempotency-Key"))
})

it("后台刷新发现原支出已退完，未提交的退款草稿也立即停用", async () => {
  const { writes } = refund()
  act(() => { client.setQueryData(pageKey, { items: [{ ...original, refunded_cents: 1234 }], page: 1, total: 40 }) })
  await waitFor(() => expect(save().disabled).toBe(true))
  expect(within(screen.getByRole("dialog")).getByDisplayValue("退款草稿")).toBeTruthy()
  expect(writes).toHaveLength(0)
})

it("前后翻页在目标页内容就绪后回到页首，同页刷新不改变位置", async () => {
  const scroll = vi.fn()
  vi.stubGlobal("scrollTo", scroll)
  openLedger()
  expect(scroll).not.toHaveBeenCalled()
  fireEvent.click(button("下一页"))
  await screen.findByText("次页第一笔")
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: "instant" })
  fireEvent.click(button("上一页"))
  await screen.findByText("咖啡")
  expect(scroll).toHaveBeenCalledTimes(2)
  await act(() => client.invalidateQueries({ queryKey: pageKey }))
  expect(scroll).toHaveBeenCalledTimes(2)
})
