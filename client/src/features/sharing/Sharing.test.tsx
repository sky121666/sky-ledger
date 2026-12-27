// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { ConfirmProvider } from "@/components/ui"
import { client, today } from "@/core"
import { setOfflineState } from "@/platform/bridge"
import { sharePreview } from "./ShareEditor"
import { Tool } from "./index"

const version = "2026-11-30T12:00:00Z"
const transaction = {
  id: 8, type: "expense", amount_cents: 100, account_id: 4, account_name: "储蓄卡", remark: "三人聚餐",
  occurred_on: "2026-11-30", updated_at: version, refunded_cents: 0,
}
const base = { transaction, other_refunded_cents: 0, basis_cents: 100, self_cents: 100, plan: null }
const plan = {
  mode: "equal", expected_cents: 66, received_cents: 0, remaining_cents: 66, receipts: [],
  participants: ["小陈", "小陆"].map((name) => ({ name, amount_cents: 33, received_cents: 0, remaining_cents: 33 })),
}
const saved = { ...base, transaction: { ...transaction, updated_at: "2026-11-30T12:00:01Z" }, plan, self_cents: 34 }
const partial = {
  ...saved, transaction: { ...transaction, updated_at: "2026-11-30T12:00:02Z", refunded_cents: 10 },
  plan: { ...plan, received_cents: 10, remaining_cents: 56,
    participants: [{ ...plan.participants[0], received_cents: 10, remaining_cents: 23 }, plan.participants[1]],
    receipts: [{ refund_id: 10, name: "小陈", account_id: 5, account_name: "钱包", amount_cents: 10, occurred_on: today() }],
  },
}
const detail = "/api/v1/transactions/8/sharing"

function mount(entry = "/tools/sharing", initial: object = base) {
  let state = initial
  const writes: { url: string; method: string; key: string | null; body: Record<string, unknown> }[] = []
  let retry = true
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET") {
      if (url === detail) return Response.json(state)
      if (url === "/api/v1/accounts") return Response.json({ items: [{ id: 4, name: "旧卡", is_archived: true }, { id: 5, name: "钱包" }] })
      if (url.startsWith("/api/v1/transactions?type=expense")) return Response.json({ items: [transaction], total: 1 })
      if (url.startsWith("/api/v1/transactions/sharing?")) return Response.json({ items: [], total: 0 })
      throw new Error("unexpected get " + url)
    }
    const body = JSON.parse(String(init.body))
    writes.push({ url, body, key: new Headers(init.headers).get("Idempotency-Key"), method: String(init.method) })
    if (url === detail && init.method === "PUT") state = saved
    else if (url === detail + "/receive") {
      state = partial
      if (retry) { retry = false; throw new TypeError("response lost") }
    } else if (url === detail + "/reverse") state = saved
    else if (url === detail + "/cancel") state = base
    else throw new Error("unexpected write " + url)
    return Response.json(state)
  })
  vi.stubGlobal("fetch", fetchMock)
  render(<MemoryRouter initialEntries={[entry]}><QueryClientProvider client={client}>
    <ConfirmProvider><Tool /></ConfirmProvider>
  </QueryClientProvider></MemoryRouter>)
  return { writes, fetchMock }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  client.clear()
  setOfflineState(false)
  vi.unstubAllGlobals()
})

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

it("无参数选择支出，三人均分不提交浮点金额，计划与实收分开", async () => {
  const { writes } = mount()
  expect(screen.getByRole("link", { name: "分期借贷 → 往来借条" }).getAttribute("href")).toBe("/liabilities?tab=lendings")
  fireEvent.click(await screen.findByText("三人聚餐"))
  await screen.findByText("新建计划")
  click("AA 均分")
  fill("付款方 1", "小陈")
  click("添加付款方")
  fill("付款方 2", "小陆")
  expect(screen.getAllByText("¥0.33")).toHaveLength(2)
  expect(screen.getByText("¥0.34")).toBeTruthy()
  expect(writes).toHaveLength(0)
  click("保存计划")
  await screen.findByText("AA 均分进度")
  expect(writes).toEqual([{ url: detail, key: null, method: "PUT", body: {
    base_updated_at: version, base_refunded_cents: 0, mode: "equal",
    participants: [{ name: "小陈", amount_cents: 0 }, { name: "小陆", amount_cents: 0 }],
  } }])
})

it("指定支出需核对再确认到账，拒绝超收，丢失响应后重试沿用原键", async () => {
  const { writes } = mount("/tools/sharing?tx=8", saved)
  await screen.findByText("AA 均分进度")
  click("记录小陈的回款")
  await screen.findByRole("combobox", { name: "收款账户" })
  const review = screen.getByRole("button", { name: "核对回款" }) as HTMLButtonElement
  await waitFor(() => expect(review.disabled).toBe(false))
  for (const invalid of ["0.34", "0.001", "-1"]) {
    fill("本次到账（元）", invalid)
    expect(review.disabled).toBe(true)
  }
  fill("本次到账（元）", "0.10")
  click("核对回款")
  expect(within(screen.getByRole("dialog")).getByText("¥0.23")).toBeTruthy()
  expect(writes).toHaveLength(0)
  click("确认到账并入账")
  await screen.findByText(/网络中断/)
  click("确认到账并入账")
  await screen.findByText("部分到账")
  expect(writes).toHaveLength(2)
  expect(writes[0].key).toBeTruthy()
  expect(writes[1]).toEqual(writes[0])
  expect(writes[0]).toMatchObject({ url: detail + "/receive", method: "POST", body: {
    amount_cents: 10, account_id: 5, confirmed: true, name: "小陈", occurred_on: today(),
    base_updated_at: saved.transaction.updated_at, base_refunded_cents: 0,
  } })
  expect(screen.getByText("¥0.23")).toBeTruthy()
})

it("撤销指定流水与取消计划均需明确确认", async () => {
  const { writes } = mount("/tools/sharing?tx=8", partial)
  await screen.findByText("部分到账")
  click("撤销回款 #10")
  click("取消")
  expect(writes).toHaveLength(0)
  click("撤销回款 #10")
  click("确认撤销回款")
  await waitFor(() => expect(screen.queryByText("部分到账")).toBeNull())
  expect(writes[0]).toMatchObject({ url: detail + "/reverse", body: { refund_id: 10, confirmed: true, base_refunded_cents: 10 } })
  click("取消计划")
  expect(writes).toHaveLength(1)
  click("确认取消计划")
  await screen.findByText("新建计划")
  expect(writes[1]).toMatchObject({ url: detail + "/cancel", body: { confirmed: true } })
})

it("非法参数不发请求", () => {
  const { fetchMock } = mount("/tools/sharing?tx=1.5")
  expect(screen.getByRole("alert").textContent).toContain("支出编号无效")
  expect(fetchMock).not.toHaveBeenCalled()
})

it("部分报销预览以净额计算，指定金额校验已收下限和同名", () => {
  const row = { name: "单位", amount: "0.25", received: 10 }
  expect(sharePreview(80, "reimbursement", [row])).toEqual({ amounts: [25], self: 55, error: "" })
  expect(sharePreview(80, "advance", [{ ...row, amount: "0.09" }]).error).toContain("已付")
  expect(sharePreview(80, "custom", [row, { ...row, name: " 单位" }]).error).toContain("不同")
})
