// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { AppContext, client, defaults } from "@/core"
import type { RecurringItem } from "@/types/api"
import { RecurringSummaryBar, summarizeRecurring } from "./RecurringSummaryBar"

afterEach(() => {
  cleanup()
  client.clear()
})

const items: RecurringItem[] = [
  { id: 1, name: "房租", type: "expense", account_id: 1, amount_cents: 300000, frequency: "monthly", auto_enabled: true, next_run_on: "2026-12-28" },
  { id: 2, name: "健身", type: "expense", account_id: 1, amount_cents: 10000, frequency: "weekly", auto_enabled: true, next_run_on: "2026-12-30" },
  { id: 3, name: "已暂停", type: "expense", account_id: 1, amount_cents: 50000, frequency: "monthly", auto_enabled: false, next_run_on: "2026-12-29" },
  { id: 4, name: "工资", type: "income", account_id: 1, amount_cents: 1000000, frequency: "monthly", auto_enabled: true, next_run_on: "2027-01-05" },
]

it("按月折算活跃周期支出并统计本月待执行笔数", () => {
  const summary = summarizeRecurring(items, "2026-12-27")
  expect(summary.activeCount).toBe(3)
  expect(summary.monthlyExpenseCents).toBe(Math.round((300000 * 12 + 10000 * 52) / 12))
  expect(summary.upcomingThisMonth).toBe(2)
})

it("周期支出概览条在有规则时展示核心指标，无规则时不渲染", () => {
  client.setQueryData(["recurring"], { items: [] })
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: defaults, user: 1, quick: () => {}, update: () => {} }}>
        <RecurringSummaryBar />
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  expect(screen.queryByRole("region", { name: "周期支出概览" })).toBeNull()
  unmount()

  client.setQueryData(["recurring"], { items })
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: defaults, user: 1, quick: () => {}, update: () => {} }}>
        <RecurringSummaryBar />
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  const bar = screen.getByRole("region", { name: "周期支出概览" })
  expect(bar.textContent).toContain("启用规则 3 项")
  expect(bar.textContent).toContain("预计月固定支出")
  expect(bar.textContent).toContain("本月待执行")
})
