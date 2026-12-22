// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { setOfflineState } from "@/platform/bridge"
import { enqueueOutboxCreate } from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { button, click, mount } from "./test/fixtures"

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
