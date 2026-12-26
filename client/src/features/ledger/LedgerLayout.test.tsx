// @vitest-environment jsdom
import { useState } from "react"
import { fireEvent, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import * as bridge from "@/platform/bridge"
import { mount, transaction } from "@/test/toolPage"
import { filtersFromParams } from "./api"
import { LedgerDayList } from "./LedgerDayList"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { Ledger } from "./Page"

it("明细页汇总条展示本期支出、收入、结余与笔数", async () => {
  vi.spyOn(bridge, "api").mockImplementation(async (path) =>
    path.startsWith("transactions?")
      ? { items: [transaction], total: 12, income_cents: 500000, expense_cents: 123450, page: 1, page_size: 30 }
      : { items: [] })
  mount("/ledger?month=2026-10", <Ledger />)
  await screen.findByText("午餐")
  const summary = within(screen.getByText("结余").closest('[data-slot="card"]') as HTMLElement)
  expect(summary.getByText("支出").parentElement?.textContent).toContain("−¥1,234.50")
  expect(summary.getByText("收入").parentElement?.textContent).toContain("+¥5,000.00")
  expect(summary.getByText("结余").parentElement?.textContent).toContain("+¥3,765.50")
  expect(summary.getByText("12 笔")).toBeTruthy()
})

it("工具栏内联类型分段器可直接切换全部/支出/收入/转账", () => {
  function Bar() {
    const [filters, setFilters] = useState(() => filtersFromParams(new URLSearchParams(), "2026-10"))
    return (
      <LedgerFilterBar
        filters={filters}
        accounts={[]}
        categories={[]}
        tags={[]}
        selectionMode={false}
        onToggleSelection={vi.fn()}
        onReset={vi.fn()}
        onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
      />
    )
  }
  mount("/ledger", <Bar />)
  const group = screen.getByRole("radiogroup", { name: "交易类型筛选" })
  expect(group.className).toContain("hidden")
  expect(group.className).toContain("md:inline-flex")
  expect(screen.getByRole("radio", { name: "全部", checked: true })).toBeTruthy()
  fireEvent.click(screen.getByRole("radio", { name: "支出" }))
  expect(screen.getByRole("radio", { name: "支出", checked: true })).toBeTruthy()
  expect(screen.getByRole("button", { name: "清除类型：支出" })).toBeTruthy()
  fireEvent.click(screen.getByRole("radio", { name: "全部" }))
  expect(screen.getByRole("radio", { name: "全部", checked: true })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "清除类型：支出" })).toBeNull()
})

it("平板及桌面端采用紧凑行高、分组间距，且日小计右缘与行尾操作列对齐", () => {
  const day1 = { ...transaction, id: 1, occurred_on: "2026-10-12" }
  const day2 = { ...transaction, id: 2, occurred_on: "2026-10-11" }
  mount(
    "/ledger",
    <LedgerDayList
      items={[day1, day2]}
      isLoading={false}
      isFetching={false}
      filters={filtersFromParams(new URLSearchParams(), "2026-10")}
      updateFilters={vi.fn()}
      resetFilters={vi.fn()}
      selectedIds={[]}
      selectionMode={false}
      onToggle={vi.fn()}
      onEdit={vi.fn()}
    />,
  )
  const rows = screen.getAllByRole("button", { name: /^编辑 / })
  expect(rows[0].className).toContain("md:min-h-[42px]")
  expect(rows[0].className).toContain("md:py-1.5")
  const daySections = document.querySelectorAll("[data-day-label]")
  expect(daySections[1].className).toContain("md:mt-3")
  const dayHeader = daySections[0].firstElementChild!
  expect(dayHeader.className).toContain("md:pr-10")
  expect(screen.getAllByText(day1.category_name)[0].className).toContain("md:text-right")
  expect(screen.getAllByText(day1.account_name)[0].className).toContain("md:text-right")
})
