// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { toast } from "sonner"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { resetMemoryOfflineStore } from "@/platform/offlineStore"
import { clearSyncMemory, enqueueOutboxCreate } from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { tools } from "@/tools/catalog"
import { ToolContent } from "@/tools/ToolContent"
import type { Statement } from "./api"

const statement: Statement = {
  account_id: 3, as_of: "2024-03-10", statement_start: "2024-02-01", statement_on: "2024-02-29",
  next_statement_on: "2024-03-31", due_on: "2024-03-10", days_until_due: 0,
  settings: { version: 1, statement_day: 31, due_day: 10, minimum_bps: 1000, minimum_floor_cents: 0,
    opening_cents: 1000, manual_minimum_cents: null },
  carry_cents: 1000, billed_cents: 8500, paid_cents: 200, offset_cents: 300, remaining_cents: 8000,
  unbilled_cents: 1200, debt_cents: 9200, available_cents: 10800, minimum_cents: 850, minimum_remaining_cents: 350,
  items: [
    { transaction_id: 5, refund_of_id: 1, occurred_on: "2024-03-04", kind: "refund", remark: "退运费", delta_cents: -300, applied_cents: 300 },
    { transaction_id: 4, refund_of_id: null, occurred_on: "2024-03-03", kind: "payment", remark: "", delta_cents: -200, applied_cents: 200 },
    { transaction_id: 2, refund_of_id: null, occurred_on: "2024-03-01", kind: "expense", remark: "咖啡", delta_cents: 1200, applied_cents: 0 },
    { transaction_id: 1, refund_of_id: null, occurred_on: "2024-02-29", kind: "expense", remark: "车票", delta_cents: 7500, applied_cents: 0 },
  ],
}

function mount({ search = "?account=3", hidden = false, fail = false, noCards = false, unsafe = false } = {}) {
  let bill = structuredClone(statement)
  if (unsafe) bill.settings.minimum_floor_cents = Number.MAX_SAFE_INTEGER + 1
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.slice("/api/v1/".length)
    if (path === "accounts") return Response.json({ items: [
      { id: 1, name: "储蓄卡", type: "bank" }, { id: 4, name: "房贷", type: "loan" },
      { id: 5, name: "旧卡", type: "credit", is_archived: true },
      ...(noCards ? [] : [
        { id: 2, name: "家庭卡", type: "credit", balance_cents: 9200, credit_limit_cents: 20000 },
        { id: 3, name: "交通卡", type: "credit", balance_cents: bill.debt_cents, credit_limit_cents: 20000 },
      ]),
    ] })
    if (path === "transactions" && init.method === "POST") {
      const body = JSON.parse(String(init.body))
      bill = { ...bill, paid_cents: 8200, remaining_cents: 0, debt_cents: 1200, minimum_remaining_cents: 0 }
      return Response.json({ id: 6, ...body, account_name: "储蓄卡", to_account_name: "交通卡" })
    }
    if (path.startsWith("liabilities/cards/")) {
      if (init.method === "PUT") {
        if (fail) return Response.json({ error: { message: "设置冲突，请刷新" } }, { status: 409 })
        const settings = JSON.parse(String(init.body))
        bill = { ...bill, settings: { ...settings, version: 2 }, minimum_cents: settings.manual_minimum_cents }
      }
      if (path.endsWith("?as_of=2024-02-28")) return Response.json({
        ...bill, as_of: "2024-02-28", statement_on: "2024-01-31", statement_start: "2024-01-01", items: [],
      })
      return Response.json({ ...bill, account_id: Number(path.split("/").at(-1)) })
    }
    return Response.json({ items: [] })
  })
  vi.stubGlobal("fetch", fetch)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  setActiveSyncUser(1)
  render(
    <MemoryRouter initialEntries={["/tools/cards" + search]}>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
          <ConfirmProvider><TipProvider>
            <ToolContent entry={tools.find(({ key }) => key === "cards")!} />
          </TipProvider></ConfirmProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return {
    reads: () => fetch.mock.calls.filter(([, init]) => init.method === "GET").map(([url]) => url),
    writes: () => fetch.mock.calls.filter(([, init]) => init.method !== "GET")
      .map(([url, init]) => ({ url, method: init.method, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) })),
  }
}

afterEach(() => {
  cleanup()
  toast.dismiss()
  client.clear()
  clearSyncMemory()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.getByRole("button", { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

it("按账户打开账单，核对已出账、出账后抵扣和上期明细", async () => {
  const { reads, writes } = mount()
  expect(await screen.findByText("今天还款")).toBeTruthy()
  expect(reads()).toContain("/api/v1/liabilities/cards/3")
  expect(reads()).not.toContain("/api/v1/liabilities/cards/2")
  expect(screen.getByText(/车票/).parentElement?.textContent).toBe("消费 · 车票")
  expect(screen.getByText("未出账").parentElement?.textContent).toContain("¥12.00")
  expect(screen.getByText("最低还需还").parentElement?.textContent).toContain("¥3.50")
  click("出账后")
  expect(screen.getByText(/退运费/).parentElement?.textContent).toBe("退款 / 报销 · 退运费")
  expect(screen.getByText(/原交易 #1/)).toBeTruthy()
  expect(screen.queryByText(/车票/)).toBeNull()
  click("上期")
  expect(await screen.findByText("历史估算")).toBeTruthy()
  expect(reads()).toContain("/api/v1/liabilities/cards/3?as_of=2024-02-28")
  expect(screen.queryByRole("button", { name: "转账还款" })).toBeNull()
  click("回到本期")
  await screen.findByText("今天还款")
  expect(writes()).toHaveLength(0)
})

it("只向原记账入口提交一次转账，保存后重新取账单，未出账不混入还款", async () => {
  const { reads, writes } = mount()
  await screen.findByText("今天还款")
  click("转账还款")
  const modal = within(await screen.findByRole("dialog"))
  expect(modal.getByText("转出账户 · 储蓄卡")).toBeTruthy()
  expect(modal.getByText("转入账户 · 交通卡")).toBeTruthy()
  const form = modal.getByDisplayValue("80.00").closest("form")!
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(await screen.findByText("本期已结清")).toBeTruthy()
  expect(writes()).toHaveLength(1)
  expect(writes()[0]).toMatchObject({ method: "POST", url: "/api/v1/transactions", body: {
    account_id: 1, to_account_id: 3, type: "transfer", amount_cents: 8000, occurred_on: "2024-03-10", remark: "还款 交通卡",
  } })
  expect(writes()[0].headers.get("Idempotency-Key")).toBeTruthy()
  expect(reads().filter((u) => u.endsWith("cards/3"))).toHaveLength(2)
  expect(button("提前还款")).toBeTruthy()
})

it("默认选首张有效卡，最低还款按尚差金额预填", async () => {
  const { reads } = mount({ search: "" })
  await screen.findByText("今天还款")
  expect(reads()).toContain("/api/v1/liabilities/cards/2")
  click("还最低额")
  expect(screen.getByDisplayValue("3.50")).toBeTruthy()
  expect(screen.getByText("转入账户 · 家庭卡")).toBeTruthy()
})

it("保存手填、保底、比例基点和期初，不写余额", async () => {
  const { writes } = mount()
  await screen.findByText("今天还款")
  click("账单设置")
  fill("每月还款日", "12")
  fill("最低还款比例（%）", "100.01")
  click("保存设置")
  expect(screen.getByRole("alert").textContent).toContain("不能超过")
  expect(writes()).toHaveLength(0)
  fill("最低还款比例（%）", "5.25")
  fill("保底金额（元）", "6.66")
  fill("本期银行最低还款额（元，可选）", "12.01")
  fill("期初欠款（元）", "45.67")
  click("保存设置")
  expect(await screen.findByText("本期最低额（手填）")).toBeTruthy()
  expect(writes()).toHaveLength(1)
  expect(writes()[0]).toMatchObject({ method: "PUT", url: "/api/v1/liabilities/cards/3", body: {
    version: 1, statement_day: 31, due_day: 12, minimum_bps: 525,
    minimum_floor_cents: 666, manual_minimum_cents: 1201, opening_cents: 4567,
  } })
})

it("版本冲突保留输入，取消后支持手动刷新", async () => {
  const { reads } = mount({ fail: true })
  await screen.findByText("今天还款")
  click("账单设置")
  fill("期初欠款（元）", "68.79")
  click("保存设置")
  expect((await screen.findByRole("alert")).textContent).toContain("设置冲突")
  expect(screen.getByDisplayValue("68.79")).toBeTruthy()
  click("取消")
  click("刷新账单")
  await waitFor(() => expect(reads().filter((url) => url.endsWith("cards/3"))).toHaveLength(2))
})

it("隐私模式遮住明细和设置金额，转账不预填", async () => {
  mount({ hidden: true })
  await screen.findByText("今天还款")
  expect(document.body.textContent).not.toContain("¥")
  click("账单设置")
  expect(screen.queryByDisplayValue("10.00", { exact: true })?.getAttribute("name")).toBe("rate")
  expect(screen.queryByLabelText("期初欠款（元）")).toBeNull()
  click("取消")
  click("转账还款")
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("")
})

it("离线提示并阻止用旧数据重复还款", async () => {
  mount()
  await screen.findByText("今天还款")
  act(() => setOfflineState(true))
  expect(screen.getByRole("status").textContent).toContain("离线")
  expect((button("转账还款") as HTMLButtonElement).disabled).toBe(true)
})

it("无信用卡时提示创建账户，不读取贷款账单", async () => {
  const { reads } = mount({ noCards: true })
  expect(await screen.findByText("还没有可用的信用卡")).toBeTruthy()
  expect(reads()).toEqual(["/api/v1/accounts"])
})

it("无效账户参数需显式改选，避免向另一张卡还款", async () => {
  const { reads } = mount({ search: "?account=4" })
  await screen.findByText("指定账户不是可用的信用卡")
  expect(reads()).toEqual(["/api/v1/accounts"])
  click("查看家庭卡")
  await screen.findByText("今天还款")
  expect(reads()).toContain("/api/v1/liabilities/cards/2")
})

it("选卡列表过滤贷款、归档卡，切换后转入目标同步切换", async () => {
  const { reads } = mount()
  await screen.findByText("今天还款")
  const prev = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  try {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "选择信用卡" }), { key: "Enter" })
    expect(await screen.findAllByRole("option")).toHaveLength(2)
    fireEvent.click(screen.getByRole("option", { name: "家庭卡" }))
    await waitFor(() => expect(reads()).toContain("/api/v1/liabilities/cards/2"))
    await screen.findByText("今天还款")
    click("转账还款")
    expect(screen.getByText("转入账户 · 家庭卡")).toBeTruthy()
  } finally {
    if (prev) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", prev)
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  }
})

it("已在线但本卡转入尚待同步时禁止重复还款", async () => {
  stubOfflineDatabase()
  mount()
  await screen.findByText("今天还款")
  await act(async () => {
    await enqueueOutboxCreate(1, "pending-card", {
      type: "transfer", account_id: 1, to_account_id: 3, amount_cents: 8000, occurred_on: "2024-03-10",
    })
  })
  expect(screen.getByRole("status").textContent).toContain("未同步变动")
  expect((button("转账还款") as HTMLButtonElement).disabled).toBe(true)
})

it("超出前端安全整数范围的备份金额不转成近似设置回写", async () => {
  mount({ unsafe: true })
  expect((await screen.findByRole("alert")).textContent).toContain("超出安全范围")
  expect((button("账单设置") as HTMLButtonElement).disabled).toBe(true)
})
