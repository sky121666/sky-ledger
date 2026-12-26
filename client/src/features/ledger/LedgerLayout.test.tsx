// @vitest-environment jsdom
import { useState } from "react"
import { fireEvent, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import * as bridge from "@/platform/bridge"
import { mount, transaction } from "@/test/toolPage"
import { filtersFromParams } from "./api"
import { LedgerDayList } from "./LedgerDayList"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { LEDGER_GRID_COLS } from "./LedgerRow"
import { Ledger } from "./Page"

it("明细页汇总条采用四列均衡指标条展示本期支出、收入、结余与笔数", async () => {
  vi.spyOn(bridge, "api").mockImplementation(async (path) =>
    path.startsWith("transactions?")
      ? { items: [transaction], total: 12, income_cents: 500000, expense_cents: 123450, page: 1, page_size: 30 }
      : { items: [] })
  mount("/ledger?month=2026-10", <Ledger />)
  await screen.findByText("午餐")
  const card = screen.getByText("结余").closest('[data-slot="card"]') as HTMLElement
  const summary = within(card)
  expect(summary.getByText("支出").parentElement?.textContent).toContain("−¥1,234.50")
  expect(summary.getByText("收入").parentElement?.textContent).toContain("+¥5,000.00")
  expect(summary.getByText("结余").parentElement?.textContent).toContain("+¥3,765.50")
  expect(summary.getByText("12 笔")).toBeTruthy()
  const strip = summary.getByText("支出").parentElement?.parentElement as HTMLElement
  expect(strip.className).toContain("sm:grid-cols-4")
  expect(strip.className).toContain("sm:divide-x")
})

it("工具栏内联类型分段器垂直居中零裁切并可直接切换全部/支出/收入/转账", () => {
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
  expect(group.className).toContain("h-9")
  expect(group.className).toContain("md:inline-flex")
  for (const label of ["全部", "支出", "收入", "转账"]) {
    const btn = screen.getByRole("radio", { name: label })
    expect(btn.className).toContain("inline-flex")
    expect(btn.className).toContain("items-center")
    expect(btn.className).toContain("justify-center")
    expect(btn.className).toContain("whitespace-nowrap")
  }
  expect(screen.getByRole("radio", { name: "全部", checked: true })).toBeTruthy()
  fireEvent.click(screen.getByRole("radio", { name: "支出" }))
  expect(screen.getByRole("radio", { name: "支出", checked: true })).toBeTruthy()
  expect(screen.getByRole("button", { name: "清除类型：支出" })).toBeTruthy()
  fireEvent.click(screen.getByRole("radio", { name: "全部" }))
  expect(screen.getByRole("radio", { name: "全部", checked: true })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "清除类型：支出" })).toBeNull()
})

it("平板及桌面端表头、日分组头与数据行共享列宽模板与统一内边距", () => {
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
  const tableHeader = screen.getByText("交易").parentElement as HTMLElement
  expect(tableHeader.className).toContain(LEDGER_GRID_COLS)
  expect(tableHeader.className).toContain("px-3")
  const rows = screen.getAllByRole("button", { name: /^编辑 / })
  expect(rows[0].className).toContain(LEDGER_GRID_COLS)
  expect(rows[0].className).toContain("px-3")
  expect(rows[0].className).toContain("rounded-[10px]")
  expect(rows[0].className).toContain("md:min-h-[42px]")
  expect(rows[0].className).toContain("md:py-1.5")
  const daySections = document.querySelectorAll("[data-day-label]")
  expect(daySections[1].className).toContain("md:mt-3")
  const dayHeader = daySections[0].firstElementChild as HTMLElement
  expect(dayHeader.className).toContain(LEDGER_GRID_COLS)
  expect(dayHeader.className).toContain("px-3")
  expect(screen.getAllByText(day1.category_name)[0].className).toContain("md:text-right")
  expect(screen.getAllByText(day1.account_name)[0].className).toContain("md:text-right")
})
