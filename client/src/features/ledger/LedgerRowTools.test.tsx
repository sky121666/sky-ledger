// @vitest-environment jsdom
import { mount, transaction } from "@/test/toolPage"
import { useState } from "react"
import * as bridge from "@/platform/bridge"
import { expect, it, vi } from "vitest"
import { fireEvent, screen } from "@testing-library/react"
import { exportLedgerCsv, filtersFromParams } from "./api"
import { LedgerDayList } from "./LedgerDayList"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { LedgerSummaryStrip } from "./LedgerSummaryStrip"
import { Ledger } from "./Page"
import { LedgerRow } from "./LedgerRow"

it("已保存交易的菜单按类型提供二级操作，键盘进入不会误触原行编辑，返回保留原筛选", async () => {
  const edit = vi.fn()
  mount("/ledger?tag=travel", <LedgerRow item={transaction} checked={false} onToggle={vi.fn()} onEdit={edit} />)
  fireEvent.keyDown(screen.getByRole("button", { name: "交易操作 编号 8" }), { key: "Enter" })
  expect((await screen.findAllByRole("menuitem")).map((e) => e.getAttribute("href"))).toEqual([
    "/tools/splits?tx=8", "/tools/sharing?tx=8", "/tools/history?tx=8",
  ])
  fireEvent.click(screen.getByRole("menuitem", { name: "报销与 AA 分摊" }))
  await screen.findByText("已打开 sharing")
  expect(edit).not.toHaveBeenCalled()
  expect(screen.getByTestId("path").textContent).toBe("/tools/sharing?tx=8")
  fireEvent.click(screen.getByRole("link", { name: "返回明细" }))
  expect(screen.getByTestId("path").textContent).toBe("/ledger?tag=travel")
})

it("普通行不挂载复选框，点击和键盘均可编辑", () => {
  const edit = vi.fn()
  mount("/ledger", <LedgerRow item={transaction} checked={false} onToggle={vi.fn()} onEdit={edit} />)
  const row = screen.getByRole("button", { name: /^编辑 / })
  fireEvent.mouseEnter(row)
  expect(row.querySelector('[role="checkbox"]')).toBeNull()
  fireEvent.click(row)
  for (const key of ["Enter", " "]) fireEvent.keyDown(row, { key })
  expect(edit).toHaveBeenCalledTimes(3)
  expect(edit).toHaveBeenCalledWith(transaction)
})

it.each([true, false])("批量模式或已有勾选时可独立切换选择，批量模式 %s", (selectionMode) => {
  const toggle = vi.fn()
  const edit = vi.fn()
  mount("/ledger", <LedgerRow item={transaction} checked={!selectionMode} selectionMode={selectionMode}
    onToggle={toggle} onEdit={edit} />)
  const box = screen.getByRole("checkbox", { name: /选择交易/, checked: !selectionMode })
  fireEvent.click(box)
  expect(toggle).toHaveBeenCalledWith(transaction.id)
  expect(edit).not.toHaveBeenCalled()
  expect(document.querySelector("button button")).toBeNull()
})

it("多个状态仅突出最高优先级，保留独立标签、退款金额与选择入口", () => {
  const item = { ...transaction, _pending: true, suspect_of_id: 5, refund_of_id: 3,
    exclude_from_stats: true, refunded_cents: 10000, tags: ["旅行", "批量整理"] }
  mount("/ledger", <LedgerRow item={item} checked selectionMode onToggle={vi.fn()} onEdit={vi.fn()} />)
  const row = screen.getByText("午餐").closest('[role="button"]')!
  expect(row.textContent).toContain(`${item.category_name} · ${item.account_name}`)
  expect(row.querySelectorAll(".entity-icon")).toHaveLength(1)
  expect(screen.getByText("待同步").className).toContain("--warn-soft")
  for (const text of ["疑似重复", "退款/报销", "不计统计", "#旅行", "#批量整理"]) {
    expect(screen.getByText(text).className).not.toContain("bg-")
  }
  expect(row.textContent).toContain("已退 ¥100.00")
  expect(screen.getByRole("checkbox", { name: /选择交易/ }).getAttribute("aria-checked")).toBe("true")
  expect(screen.getByRole("button", { name: /^编辑 / })).toBe(row)
})

it("桌面列头与明细对应，标签和次级状态位于交易标题下方", () => {
  const item = { ...transaction, tags: ["旅行"], suspect_of_id: 5, refund_of_id: 3, exclude_from_stats: true }
  mount("/ledger", <LedgerDayList items={[item]} isLoading={false} isFetching={false}
    filters={filtersFromParams(new URLSearchParams(), "2026-10")} updateFilters={vi.fn()} resetFilters={vi.fn()}
    selectedIds={[item.id]} selectionMode onToggle={vi.fn()} onEdit={vi.fn()} />)
  const header = screen.getByText("交易").closest(".hidden")!
  expect(header.classList.contains("lg:flex")).toBe(true)
  expect(header.textContent).toBe("交易分类账户金额")
  const row = screen.getByRole("button", { name: /^编辑 / })
  expect(row.textContent).toContain(`${item.category_name} · ${item.account_name}`)
  expect(row.querySelector("button button")).toBeNull()
  const title = screen.getByText("午餐").parentElement!
  const extras = screen.getByText("#旅行").parentElement!.parentElement!
  expect(screen.getByText("#旅行").parentElement!.textContent).toBe("#旅行")
  expect(title.className).toContain("lg:col-start-1")
  expect(title.className).toContain("lg:row-start-1")
  expect(title.contains(screen.getByText("疑似重复"))).toBe(true)
  expect(extras.className).toContain("lg:col-start-1")
  expect(extras.className).toContain("lg:row-start-2")
  expect(extras.contains(screen.getByText("退款/报销"))).toBe(true)
  expect(screen.getByText(item.category_name).className).toContain("lg:col-start-2")
  expect(screen.getByText(item.account_name).className).toContain("lg:col-start-3")
})

it("高级筛选默认禁用交互，收起保留节点并可逐个清除激活条件", async () => {
  function Filters() {
    const [filters, setFilters] = useState(() => filtersFromParams(new URLSearchParams(), "2026-10"))
    return <LedgerFilterBar filters={filters} accounts={[]} categories={[]} tags={[]} onReset={vi.fn()}
      selectionMode={false} onToggleSelection={vi.fn()} onChange={(patch) => setFilters({ ...filters, ...patch })} />
  }
  mount("/ledger", <Filters />)
  const filter = screen.getByRole("button", { name: /筛选/, expanded: false })
  for (const name of ["全部时间", "类型", "金额"]) {
    expect(screen.getByText(name).closest("[inert]")?.getAttribute("data-open")).toBe("false")
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  fireEvent.click(filter)
  const amount = screen.getByRole("button", { name: "金额" })
  const all = screen.getByRole("button", { name: "全部时间", pressed: false })
  fireEvent.click(all)
  expect(all.getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(screen.getByRole("button", { name: "类型" }))
  fireEvent.click(await screen.findByRole("button", { name: "支出" }))
  fireEvent.click(filter)
  expect(amount.isConnected).toBe(true)
  expect(amount.closest("[inert]")?.getAttribute("data-open")).toBe("false")
  expect(screen.queryByRole("button", { name: "金额" })).toBeNull()
  expect(filter.textContent).toBe("筛选2")
  fireEvent.click(screen.getByRole("button", { name: "清除类型：支出" }))
  expect(filter.textContent).toBe("筛选1")
  fireEvent.click(screen.getByRole("button", { name: "清除全部时间" }))
  expect(filter.textContent).toBe("筛选")
  expect(document.querySelector("button button")).toBeNull()
})

it("工具菜单首项开启批量选择，可独立退出", async () => {
  vi.spyOn(bridge, "api").mockImplementation(async (path) =>
    path.startsWith("transactions?") ? { items: [transaction], total: 1 } : { items: [] })
  mount("/ledger", <Ledger />)
  await screen.findByText("午餐")
  expect(screen.queryByRole("button", { name: "批量选择" })).toBeNull()
  fireEvent.keyDown(screen.getByRole("button", { name: "工具" }), { key: "Enter" })
  const batch = await screen.findByRole("menuitem", { name: "批量选择" })
  expect(screen.getAllByRole("menuitem")[0]).toBe(batch)
  fireEvent.click(batch)
  expect(screen.getAllByRole("checkbox", { name: /选择交易/ })).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "退出批量", pressed: true }))
  expect(screen.queryByRole("checkbox", { name: /选择交易/ })).toBeNull()
})

it.each([0, 2])("批量操作栏随已选笔数 %i 展开或收起", (selectedCount) => {
  mount("/ledger", <LedgerSummaryStrip selectedCount={selectedCount} onBatchEdit={vi.fn()}
    onBatchDelete={vi.fn()} onClearSelection={vi.fn()} />)
  const edit = screen.getByText(`已选 ${selectedCount} 笔`)
  expect(edit.closest(".collapse-grid")?.getAttribute("data-open")).toBe(String(selectedCount > 0))
  expect(Boolean(screen.queryByRole("button", { name: "批量编辑" }))).toBe(selectedCount > 0)
})

it("导出当前筛选 CSV 保留全部筛选条件，日期优先于月份且不分页", async () => {
  const download = vi.spyOn(bridge, "download").mockResolvedValue("saved")
  const criteria = { q: "午餐 & 茶", type: "expense", account_id: "7", category_id: "12", tag: "出差",
    min_amount_cents: "0", max_amount_cents: "2500" }
  const filters = filtersFromParams(new URLSearchParams(criteria), "2026-10")
  const range = { start: "2026-10-01", end: "2026-10-15" }
  await exportLedgerCsv(filters)
  await exportLedgerCsv({ ...filters, ...range })
  expect(download).toHaveBeenCalledTimes(2)
  for (const [index, [path, name]] of download.mock.calls.entries()) {
    const [endpoint, query] = path.split("?")
    expect(endpoint).toBe("transactions/export/csv")
    expect(name).toBe("sky-ledger.csv")
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({ ...criteria, ...(index ? range : { month: filters.month }) })
  }
})

it("展开日历后可补记选中日，再点同一天恢复原月", () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const onQuickAddDate = vi.fn()
  const onChange = vi.fn()
  function CalendarFilters() {
    const [filters, setFilters] = useState(() => filtersFromParams(new URLSearchParams(), "2026-10"))
    return <LedgerFilterBar filters={filters} accounts={[]} categories={[]} tags={[]} onReset={vi.fn()}
      onQuickAddDate={onQuickAddDate} selectionMode={false} onToggleSelection={vi.fn()} onChange={(patch) => {
        onChange(patch)
        setFilters({ ...filters, ...patch })
      }} />
  }
  mount("/ledger", <CalendarFilters />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "日历", expanded: false }))
  expect(api).toHaveBeenCalledWith("analytics/trend?period=month&value=2026-10")
  const day = screen.getByText("15", { selector: "span" }).closest("button")!
  expect(day.closest("[inert]")).toBeNull()
  fireEvent.click(day)
  expect(onChange).toHaveBeenLastCalledWith({ start: "2026-10-15", end: "2026-10-15", month: "" })
  expect(day.getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(screen.getByRole("button", { name: "补记这一天" }))
  expect(onQuickAddDate).toHaveBeenCalledWith("2026-10-15")
  fireEvent.click(day)
  expect(screen.queryByRole("button", { name: "补记这一天" })).toBeNull()
  expect(onChange).toHaveBeenLastCalledWith({ start: "", end: "", month: "2026-10" })
})

it("汇总条显示当前搜索，清除后省略筛选横幅", () => {
  const reset = vi.fn()
  function Summary() {
    const [context, setContext] = useState<string | undefined>("搜索“午餐”")
    return <LedgerSummaryStrip selectedCount={0} onBatchEdit={vi.fn()} onBatchDelete={vi.fn()}
      onClearSelection={vi.fn()} filterContext={context} onResetFilters={() => { reset(); setContext(undefined) }} />
  }
  mount("/ledger", <Summary />)
  expect(screen.getByText("当前筛选：搜索“午餐”")).toBeTruthy()
  const clear = screen.getByRole("button", { name: "清除当前条件" })
  expect(clear.textContent).toBe("清除筛选")
  expect(screen.queryByRole("button", { name: /筛选/ })).toBeNull()
  fireEvent.click(clear)
  expect(reset).toHaveBeenCalledOnce()
  expect(screen.queryByText(/当前筛选/)).toBeNull()
  expect(screen.queryByText("清除筛选")).toBeNull()
})

it("带附件的明细行展示附件数量提示", () => {
  mount("/ledger", <LedgerRow item={{ ...transaction, file_count: 2 }} checked={false} onToggle={vi.fn()} onEdit={vi.fn()} />)
  expect(screen.getByText("2 个附件")).toBeTruthy()
})
