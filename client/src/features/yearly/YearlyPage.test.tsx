// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults, invalidateDomainQueries } from "@/core"
import type { YearReport } from "./api"
import { Tool } from "./index"

const zero = { income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 }

function report(year = "2024"): YearReport {
  const start = { ...zero, expense_cents: -501, balance_cents: 501, refund_count: 1 }
  const end = { ...zero, income_cents: 1001, expense_cents: 2000, balance_cents: -999, tx_count: 2 }
  return {
    current: { year, income_cents: 1001, expense_cents: 1499, balance_cents: -498, tx_count: 2, refund_count: 1 },
    previous: { ...zero, year: String(Number(year) - 1), income_cents: 1500, expense_cents: 1000, balance_cents: 500, tx_count: 2 },
    months: Array.from({ length: 12 }, (_, i) => ({
      ...(i === 0 ? start : i === 11 ? end : zero), label: `${year}-${String(i + 1).padStart(2, "0")}`,
    })),
    expense_categories: { total_cents: 1499, items: [
      { category_id: null, name: "未分类", icon: "circle", amount_cents: 2000, percent: 100, tx_count: 1 },
      { category_id: 1, name: "交通退款", icon: "car", amount_cents: -501, percent: 0, tx_count: 0 },
    ] },
    income_categories: { total_cents: 1001, items: [
      { category_id: 2, name: "工资", icon: "coffee", amount_cents: 1001, percent: 100, tx_count: 1 },
    ] },
  }
}

function open(fetch: typeof window.fetch, hidden = false) {
  const print = vi.fn()
  vi.stubGlobal("print", print)
  vi.stubGlobal("fetch", fetch)
  const root = document.createElement("div")
  root.id = "root"
  document.body.appendChild(root)
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/tools/yearly?year=2024"]}>
        <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, quick: vi.fn(), update: vi.fn() }}>
          <div className="app-shell">
            <aside>私密账户</aside>
            <main className="sky-main">
              <nav>功能中心</nav>
              <button>确认付款</button>
              <Tool />
            </main>
          </div>
          <div role="dialog">编辑交易</div>
        </AppContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>, { container: root },
  )
  return print
}

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "导出 PDF" })

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

it("请求所选年，呈现上年比较、负数、退款和 12 个月，导出仅调用一次系统打印", async () => {
  const fetch = vi.fn(async () => Response.json(report()))
  const print = open(fetch)
  expect(button().disabled).toBe(true)
  const page = await screen.findByTestId("yearly-report")
  expect(fetch).toHaveBeenCalledWith("/api/v1/analytics/yearly?year=2024", expect.objectContaining({ method: "GET" }))
  expect(page.dataset.year).toBe("2024")
  expect(page.textContent).toContain("−¥4.98")
  expect(screen.getByText("+¥10.01").className).toContain("text-[var(--income)]")
  expect(screen.getByText("−¥14.99").className).toContain("text-[var(--danger)]")
  expect(page.textContent).toContain("2023 年 ¥5.00")
  expect(page.textContent).toContain("比上年少 ¥9.98")
  const rows = screen.getByTestId("yearly-months").querySelectorAll("tbody tr")
  expect(rows).toHaveLength(12)
  expect(rows[0].textContent).toContain("−5.01")
  expect(rows[11].textContent).toContain("−9.99")
  expect(within(screen.getByRole("table", { name: "支出分类" })).getByText("交通退款")).toBeTruthy()
  expect(screen.getByText(/另存为 PDF/)).toBeTruthy()
  fireEvent.click(button())
  expect(print).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it("打印样式隔离外壳、弹窗和交互控件，长中文分类全部保留且允许跨页", async () => {
  const data = report()
  data.income_categories.items = Array.from({ length: 100 }, (_, i) => ({
    ...data.income_categories.items[0], category_id: i + 2, name: `稿酬及其他劳务报酬（第${i + 1}项）`,
    amount_cents: i ? 10 : 11, percent: i ? 1 : 1.1,
  }))
  open(async () => Response.json(data))
  const page = await screen.findByTestId("yearly-report")
  const sheet = document.querySelector('style[media="print"]')?.textContent ?? ""
  expect(sheet).toContain("size: A4 portrait")
  expect(sheet).toContain("Noto Sans CJK SC")
  expect(sheet).toContain("break-inside: avoid")
  expect(sheet).toContain("table-header-group")

  // jsdom has no paged media. Apply the same rules as ordinary CSS to
  // exercise selectors against the shell, including elements outside #root.
  const applied = document.createElement("style")
  applied.textContent = sheet
  const toast = document.createElement("aside")
  document.body.appendChild(toast)
  document.head.appendChild(applied)
  try {
    expect(getComputedStyle(page).display).toBe("block")
    expect(within(page).getByRole("heading", { name: "2024 年度报告" })).toBeTruthy()
    const graph = page.querySelector(".yearly-plot")!
    expect(getComputedStyle(graph).display).toBe("block")
    expect(graph.querySelectorAll("circle")).toHaveLength(12)
    expect(graph.querySelector("path")?.getAttribute("d")).toMatch(/^M.*C/)
    expect(graph.innerHTML).not.toMatch(/Infinity|NaN/)
    expect(getComputedStyle(toast).display).toBe("none")
    expect(screen.queryAllByRole("button")).toHaveLength(0)
    expect(screen.queryByRole("navigation")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("complementary")).toBeNull()
    const table = screen.getByRole("table", { name: "收入分类" })
    expect(within(table).getAllByRole("rowheader")).toHaveLength(100)
    expect(within(table).getByRole("rowheader", { name: "稿酬及其他劳务报酬（第100项）" })).toBeTruthy()
  } finally {
    applied.remove()
    toast.remove()
  }
  expect(button().disabled).toBe(false)
})

it("切年时不能导出旧数据，空年仍可查看和打印", async () => {
  let resolve!: (response: Response) => void
  const waiting = new Promise<Response>((done) => { resolve = done })
  const print = open(async (url) => String(url).endsWith("2023") ? waiting : Response.json(report()))
  await screen.findByTestId("yearly-report")
  fireEvent.click(screen.getByRole("button", { name: "上一年" }))
  await waitFor(() => expect(screen.queryByTestId("yearly-report")).toBeNull())
  expect(button().disabled).toBe(true)
  fireEvent.click(button())
  expect(print).not.toHaveBeenCalled()
  const empty = report("2023")
  empty.current = { year: "2023", ...zero }
  empty.previous = { year: "2022", ...zero }
  empty.months = empty.months.map(({ label }) => ({ label, ...zero }))
  empty.expense_categories = empty.income_categories = { total_cents: 0, items: [] }
  resolve(Response.json(empty))
  await screen.findByText("本年暂无计入统计的收支")
  expect(screen.getByTestId("yearly-report").dataset.year).toBe("2023")
  expect(screen.getAllByText("与上年持平")).toHaveLength(3)
  fireEvent.click(button())
  expect(print).toHaveBeenCalledTimes(1)
})

it("隐藏金额时屏幕和打印 DOM 均无金额、比例或图形", async () => {
  const print = open(async () => Response.json(report()), true)
  const page = await screen.findByTestId("yearly-report")
  expect(page.textContent).not.toMatch(/¥|%|14\.99|5\.01|4\.98|10\.01/)
  expect(page.querySelector("svg")).toBeNull()
  expect(button().disabled).toBe(true)
  fireEvent.click(button())
  expect(print).not.toHaveBeenCalled()
})

it("请求失败允许重试，数据变更刷新年报，打印失败给出可操作的提示", async () => {
  const fetch = vi.fn(async () => Response.json(report()))
    .mockResolvedValueOnce(Response.json({ error: { message: "暂时无法访问" } }, { status: 503 }))
  const print = open(fetch)
  await screen.findByText("年度报告加载失败")
  expect(button().disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "重试" }))
  await screen.findByTestId("yearly-report")
  await invalidateDomainQueries("transactions")
  expect(fetch).toHaveBeenCalledTimes(3)
  await waitFor(() => expect(button().disabled).toBe(false))
  print.mockImplementation(() => { throw Error("unavailable") })
  fireEvent.click(button())
  expect(screen.getByRole("alert").textContent).toContain("无法打开打印")
})

it("只有跨年退款也保留负支出和对应的正净额，不当作空年", async () => {
  const data = report()
  const { label: _, ...refund } = data.months[0]
  data.current = { year: "2024", ...refund }
  data.months[11] = { label: "2024-12", ...zero }
  data.income_categories = { total_cents: 0, items: [] }
  data.expense_categories = { total_cents: -501, items: [data.expense_categories.items[1]] }
  open(async () => Response.json(data))
  const page = await screen.findByTestId("yearly-report")
  expect(page.textContent).toContain("收支 0 笔 · 退款 1 笔")
  expect(page.textContent).toContain("总支出−¥5.01")
  expect(page.textContent).toContain("净额¥5.01")
  expect(page.textContent).not.toContain("本年暂无计入统计的收支")
  expect(page.textContent).not.toMatch(/NaN|Infinity/)
})

it("接口金额超过安全整数时拒绝导出舍入后的金额", async () => {
  const data = report()
  data.current.expense_cents = Number.MAX_SAFE_INTEGER + 1
  const print = open(async () => Response.json(data))
  await screen.findByText("金额超出可精确显示的范围")
  fireEvent.click(button())
  expect(print).not.toHaveBeenCalled()
  expect(screen.queryByTestId("yearly-report")).toBeNull()
})
