// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { Analytics } from "./Page"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AppContext, defaults } from "@/core"
import { buildSankeyLayout, type SankeyLayout } from "./sankeyLayout"
import { CashFlowSankeyCard } from "./CashFlowSankeyCard"
import { AnalyticsSummaryRow } from "./AnalyticsSummaryRow"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function row(category_id: number, name: string, amount_cents: number) {
  return { category_id, name, amount_cents, icon: "wallet", percent: 0 }
}

const incomeRows = [row(1, "工资", 10000)]
const expenseRows = [row(2, "餐饮", 3000), row(3, "交通", 1000)]
const props = { incomeRows, expenseRows, period: "month", monthValue: "2026-03" } as const

function checkBalance({ sources, targets, links, totalFlow }: SankeyLayout) {
  for (const nodes of [sources, targets]) {
    expect(nodes.reduce((sum, node) => sum + node.value, 0)).toBe(totalFlow)
    for (const node of nodes) {
      const connected = links.filter(link => link.sourceId === node.id || link.targetId === node.id)
      expect(connected.reduce((sum, link) => sum + link.value, 0)).toBe(node.value)
      expect(node.y + node.h).toBeLessThanOrEqual(270)
      expect(node.h).toBeGreaterThanOrEqual(7.999999)
    }
  }
  for (const ids of [links.map(l => l.sourceId), links.map(l => l.targetId)]) {
    const order = ids.map(id => [...sources, ...targets].find(n => n.id === id)!.index)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  }
}

it("盈余流向本期储蓄", () => {
  const layout = buildSankeyLayout(props)
  expect(layout.targets.at(-1)).toMatchObject({ kind: "savings", name: "本期储蓄", value: 6000 })
  checkBalance(layout)
})

it("赤字从动用存款补足", () => {
  const layout = buildSankeyLayout({ incomeRows: [row(1, "工资", 2500)], expenseRows })
  expect(layout.sources.at(-1)).toMatchObject({ kind: "deficit", name: "动用存款", value: 1500 })
  checkBalance(layout)
})

it("无正额分类时返回空布局", () => {
  const empty = buildSankeyLayout({ incomeRows: [], expenseRows: [] })
  expect(empty).toEqual({ sources: [], targets: [], links: [], incomeTotal: 0, expenseTotal: 0, totalFlow: 0, savingsCents: 0 })
  expect(buildSankeyLayout({ incomeRows: [row(1, "零", 0)], expenseRows: [row(2, "退款", -1)] })).toEqual(empty)
})

it("收入前五、支出前六以外分别合并，极小分类可见且流带不交叉", () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(i + 2, String(i), i + 1))
  const layout = buildSankeyLayout({ incomeRows: [...rows, ...incomeRows], expenseRows: rows })
  expect(layout.targets[6]).toMatchObject({ name: "其他支出", kind: "other", value: 3 })
  expect(layout.sources[5]).toMatchObject({ name: "其他收入", kind: "other", value: 10 })
  checkBalance(layout)
})

function Location() {
  const { pathname, search } = useLocation()
  return <output>{pathname}{search}</output>
}

function wrap(children: React.ReactNode, hidden = false, path = "/") {
  return (
    <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, hide_amounts: hidden } }}>
      <MemoryRouter initialEntries={[path]}>{children}<Location /></MemoryRouter>
    </AppContext.Provider>
  )
}

it("展示分类、储蓄与流带，悬停联动金额和高亮，离开复位", () => {
  const { container } = render(wrap(<CashFlowSankeyCard {...props} />))
  screen.getByText("资金流向")
  screen.getByText("工资")
  screen.getByText("本期储蓄")
  const paths = screen.getByRole("img", { name: "收支资金流向图" }).querySelectorAll("path")
  expect(paths).toHaveLength(3)
  const node = screen.getByRole("button", { name: "餐饮" })
  fireEvent.mouseEnter(node)
  expect(screen.getAllByText("餐饮")).toHaveLength(2)
  expect(container.querySelector("strong")?.textContent).toBe("¥30.00")
  screen.getByText("占总流量 30.0%")
  expect(paths[0].getAttribute("fill-opacity")).toBe("0.72")
  expect(paths[1].getAttribute("fill-opacity")).toBe("0.1")
  fireEvent.mouseLeave(node)
  screen.getByText("总流量")
  expect(container.querySelector("strong")?.textContent).toBe("¥100.00")
  expect(paths[0].getAttribute("fill-opacity")).toBe("0.34")
  fireEvent.mouseEnter(paths[1])
  screen.getByText("工资 → 交通")
  expect(container.querySelector("strong")?.textContent).toBe("¥10.00")
})

it("占比 0.47% 的节点显示 <1%", () => {
  render(wrap(<CashFlowSankeyCard {...props} expenseRows={[row(2, "餐饮", 47)]} />))
  expect(screen.getByRole("button", { name: "餐饮" }).textContent).toBe("餐饮<1%")
})

it("点击收入分类带入类型与月份，支出分类支持键盘按年跳转", () => {
  const view = render(wrap(<CashFlowSankeyCard {...props} />))
  fireEvent.click(screen.getByRole("button", { name: "工资" }))
  screen.getByText("/ledger?type=income&month=2026-03&category_id=1")
  view.rerender(wrap(<CashFlowSankeyCard {...props} period="year" />))
  screen.getByText("全年流向")
  const node = screen.getByRole("button", { name: "交通" })
  fireEvent.focus(node)
  screen.getByText("占总流量 10.0%")
  fireEvent.keyDown(node, { key: " " })
  screen.getByText("/ledger?start=2026-01-01&end=2026-12-31&category_id=3")
})

it("隐藏金额时遮罩储蓄率、流带占比和动用存款金额", () => {
  const view = render(wrap(<CashFlowSankeyCard {...props} />, true))
  screen.getByText("储蓄率 ••••")
  expect(view.container.textContent).not.toMatch(/[¥%\d]/)
  const path = view.container.querySelector("path")!
  fireEvent.mouseEnter(path)
  screen.getByText("占总流量 ••••")
  expect(view.container.textContent).not.toMatch(/[¥%\d]/)
  fireEvent.mouseLeave(path)
  view.rerender(wrap(<CashFlowSankeyCard {...props} incomeRows={[]} />, true))
  expect(view.container.querySelectorAll("strong")).toHaveLength(2)
  expect(view.container.textContent).not.toMatch(/[¥%\d]/)
})

it("涨跌胶囊区分收入和支出方向、零涨幅与缺少基期", () => {
  const overview = {
    period: "month" as const, value: "2026-03", income_cents: 1100, expense_cents: 1200, balance_cents: -100,
    savings_rate_bps: -909, tx_count: 2, prev_income_cents: 1000, prev_expense_cents: 1000,
  }
  const view = render(wrap(<AnalyticsSummaryRow overview={overview} period="month" />))
  expect(view.container.querySelectorAll('[data-slot="card"]')).toHaveLength(3)
  screen.getByText("入不敷出")
  expect(screen.getByText("环比 +10.0%").className).toContain("--accent-soft")
  expect(screen.getByText("环比 +20.0%").className).toContain("--warn-soft")
  const next = { ...overview, prev_income_cents: 1100, prev_expense_cents: 0 }
  view.rerender(wrap(<AnalyticsSummaryRow overview={next} period="year" />))
  expect(screen.getByText("同比 0.0%").className).toContain("--muted")
  view.rerender(wrap(<AnalyticsSummaryRow overview={overview} period="month" />, true))
  screen.getByText("储蓄率 ••••")
  expect(view.container.textContent).not.toMatch(/[¥%]/)
})

it("长名称保留完整可访问标签，未分类节点与真实分类互不干扰", () => {
  const name = "项目额外收入分类名称"
  const rows = [row(1, name, 9000), { ...row(2, "未分类", 1000), category_id: null }]
  const view = render(wrap(<CashFlowSankeyCard {...props} incomeRows={rows} />))
  screen.getByText("项目额外收入分…")
  fireEvent.mouseEnter(screen.getByText("未分类"))
  expect(view.container.querySelector("strong")?.textContent).toBe("¥10.00")
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" })
  screen.getByText("/ledger?type=income&month=2026-03&category_id=1")
})

it("手机端改为可读资金来源去向列表，支持下钻和隐私遮罩", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const view = render(wrap(<CashFlowSankeyCard {...props} expenseRows={[row(2, "餐饮", 47)]} />))
  expect(screen.queryByRole("img", { name: "收支资金流向图" })).toBeNull()
  screen.getByRole("region", { name: "资金来源" })
  screen.getByRole("region", { name: "资金去向" })
  expect(screen.getAllByText("<1%").length).toBeGreaterThanOrEqual(2)
  fireEvent.click(screen.getByRole("button", { name: /餐饮/ }))
  screen.getByText("/ledger?month=2026-03&category_id=2")
  view.rerender(wrap(<CashFlowSankeyCard {...props} />, true))
  expect(view.container.querySelector('[data-slot="card"]')?.textContent).not.toMatch(/[¥%\d]/)
})

it("手机端将结余和两项收支合并为单卡", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const view = render(wrap(<AnalyticsSummaryRow period="month" overview={{
    period: "month", value: "2026-03", income_cents: 1000, expense_cents: 1200, balance_cents: -200,
    savings_rate_bps: -2000, tx_count: 2, prev_income_cents: 1000, prev_expense_cents: 1000,
  }} />))
  expect(view.container.querySelectorAll('[data-slot="card"]')).toHaveLength(1)
  for (const label of ["本期结余", "2 笔", "总收入", "总支出", "入不敷出", "储蓄率 -20.0%"]) screen.getByText(label)
  expect(screen.getByText("环比 0.0%").className).toContain("--muted")
  expect(screen.getByText("环比 +20.0%").className).toContain("--warn-soft")
})

function mountAnalytics(search: string) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } })
  render(wrap(<QueryClientProvider client={client}><Analytics /></QueryClientProvider>, false, "/analytics?" + search))
}
const button = (name: string) => screen.getByRole("button", { name })

it("统计从 URL 恢复年度，切换单一视图保留月份和周期", async () => {
  mountAnalytics("period=year&month=2026-03")
  expect(button("年度").getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(button("月度"))
  screen.getByText("/analytics?month=2026-03")
  expect(screen.queryByText(/流向与日历|净值与标签/)).toBeNull()
  fireEvent.click(button("年度"))
  const path = "/analytics?month=2026-03&period=year"
  screen.getByText(path)
  const views = [["流向", "flow", "资金流向"], ["日历", "calendar", "收支日历"],
    ["净值", "networth", "净资产走势"], ["标签", "tags", "标签分析"]]
  expect(button("概览").getAttribute("aria-pressed")).toBe("true")
  for (const [name, key, title] of views) {
    fireEvent.click(button(name))
    await screen.findByText(title)
    screen.getByText(path + "&view=" + key)
    for (const [, other, label] of views) if (other !== key) expect(screen.queryByText(label)).toBeNull()
  }
  fireEvent.click(button("概览"))
  screen.getByText(path)
})

it.each([["wealth", "净值"], ["cashflow", "流向"]])("旧统计参数 %s 选中%s", (view, name) => {
  mountAnalytics(`view=${view}&month=2026-03`)
  expect(button(name).getAttribute("aria-pressed")).toBe("true")
})
