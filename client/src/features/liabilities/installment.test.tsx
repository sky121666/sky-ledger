// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client, decimal } from "@/core"
import type { InstallmentPlan, LendingItem } from "@/types/api"
import { Liabilities } from "./Page"
import { LendingsTool, LiabilitiesTool } from "./LiabilityViews"

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function showPlan(fields: Partial<InstallmentPlan>) {
  const plan: InstallmentPlan = {
    id: 1, name: "模拟", account_id: 2, account_name: "贷款", total_cents: 30000,
    remaining_cents: 28000, installment_cents: 10000, total_periods: 3, paid_periods: 0,
    due_day: 25, next_due_date: "2026-12-25", status: "active", note: "", ...fields,
  }
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ items: [] }))
  vi.stubGlobal("fetch", fetch)
  client.setQueryData(["accounts"], { items: [{ id: 1, type: "bank", name: "银行" }, { id: 2, type: "loan", name: "贷款" }] })
  client.setQueryData(["liabilities/plans"], { items: [plan] })
  client.setQueryData(["liabilities/overview"], { active_plans_count: 1, total_remaining_debt_cents: plan.remaining_cents })
  client.setQueryData(["liabilities/lendings"], { items: [] })
  render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <Liabilities />
      </ConfirmProvider>
    </QueryClientProvider>,
  )
  return fetch
}

it.each([
  { name: "首期部分还款", fields: {}, due: 8000 },
  { name: "跨期余款", fields: { remaining_cents: 17501, paid_periods: 1 }, due: 7501 },
  { name: "尾款", fields: { total_cents: 15000, remaining_cents: 5000, total_periods: 2, paid_periods: 1 }, due: 5000 },
  { name: "末期补齐分差", fields: { total_cents: 30001, remaining_cents: 10001, paid_periods: 2 }, due: 10001 },
])("$name 的计划卡与还款表单金额一致", ({ fields, due }) => {
  showPlan(fields)
  const amount = decimal(due)
  expect(screen.getByText("本期应还").parentElement?.parentElement?.textContent).toContain("¥" + amount)
  fireEvent.click(screen.getByRole("button", { name: "还款" }))
  expect(within(screen.getByRole("dialog")).getByDisplayValue(amount).getAttribute("name")).toBe("amount")
})

it("编辑仍显示约定每期金额，登记还款超过余额时保留输入，允许跨期", async () => {
  const fetch = showPlan({})
  fireEvent.click(screen.getByRole("button", { name: "编辑" }))
  expect(screen.getByDisplayValue("100.00").getAttribute("name")).toBe("installment")
  fireEvent.click(screen.getByRole("button", { name: "取消" }))
  fireEvent.click(screen.getByRole("button", { name: "还款" }))
  const dialog = within(screen.getByRole("dialog"))
  const input = dialog.getByDisplayValue("80.00")
  expect(dialog.getByText("¥80.00").parentElement?.textContent).toContain("未还满时到期日不变")
  fireEvent.change(input, { target: { value: "280.01" } })
  fireEvent.click(dialog.getByRole("button", { name: "还款" }))
  expect(dialog.getByRole("alert").textContent).toContain("超出")
  expect(dialog.getByDisplayValue("280.01")).toBe(input)
  expect(dialog.getByText("¥80.00")).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "180.01" } })
  fireEvent.click(dialog.getByRole("button", { name: "还款" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  const call = fetch.mock.calls.find(([url]) => url.endsWith("liabilities/plans/1/pay"))
  expect(JSON.parse(String(call?.[1].body))).toMatchObject({ amount_cents: 18001, from_account_id: 1 })
})

it("已还清分期卡显示已还总额与单个已结清徽章，不再显示本期应还或还款按钮", () => {
  showPlan({ status: "paid", remaining_cents: 0, total_cents: 360000, paid_periods: 6, total_periods: 6 })
  expect(screen.getByText("已还总额").parentElement?.textContent).toContain("¥3,600.00")
  expect(screen.getByText("已全部还清")).toBeTruthy()
  expect(screen.getAllByText("已结清")).toHaveLength(1)
  expect(screen.queryByText("本期应还")).toBeNull()
  expect(screen.queryByText("剩余待还")).toBeNull()
  expect(screen.queryByRole("button", { name: "还款" })).toBeNull()
})

it("已结清借条显示已全额收回与本金，隐藏待收回与到期日", () => {
  const item: LendingItem = {
    id: 2, counterparty: "林雨", direction: "lent", principal_cents: 120000,
    remaining_cents: 0, due_date: "2026-08-01", status: "settled", note: "", records: [],
  }
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [] })))
  client.setQueryData(["liabilities/lendings"], { items: [item] })
  client.setQueryData(["liabilities/overview"], { active_plans_count: 0, total_remaining_debt_cents: 0 })
  render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <LendingsTool />
      </ConfirmProvider>
    </QueryClientProvider>,
  )
  expect(screen.getByText("已全额收回").parentElement?.textContent).toContain("¥1,200.00")
  expect(screen.getByText("已结清")).toBeTruthy()
  expect(screen.queryByText("待收回")).toBeNull()
  expect(screen.queryByText("2026-08-01 到期")).toBeNull()
})

it("往来借条页签展示与报销 AA 分摊的边界提示链接", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [] })))
  client.setQueryData(["liabilities/lendings"], { items: [] })
  client.setQueryData(["liabilities/overview"], { active_plans_count: 0, total_remaining_debt_cents: 0, receivable_cents: 0, payable_cents: 0 })
  render(
    <MemoryRouter initialEntries={["/liabilities?tab=lendings"]}>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <LiabilitiesTool />
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  expect(screen.getByRole("link", { name: "报销与 AA 分摊" }).getAttribute("href")).toBe("/tools/sharing")
})
