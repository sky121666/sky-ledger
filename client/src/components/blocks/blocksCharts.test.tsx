// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { TipProvider } from "@/components/ui"
import { BarList } from "./BarList"
import { MetricCard } from "./MetricCard"
import { SankeyFlowCard } from "./SankeyFlowCard"
import { buildGenericSankeyLayout } from "./sankeyMath"
import { SpendingTracker } from "./SpendingTracker"

afterEach(cleanup)

it("指标卡显示带符号金额和涨跌，操作与整卡下钻独立", () => {
  const onClick = vi.fn()
  const { rerender } = render(<MetricCard title="净收入" valueCents={123456} signed onClick={onClick}
    delta={{ label: "+5%", tone: "positive" }} action={<button>更多</button>} />)
  screen.getByText("+¥1,234.56")
  screen.getByText("+5%")
  fireEvent.click(screen.getByText("更多"))
  expect(onClick).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "净收入" }))
  expect(onClick).toHaveBeenCalledOnce()
  rerender(<MetricCard title="净收入" valueCents={123456} hidden />)
  screen.getByText("••••")
  expect(screen.queryByText(/1,234/)).toBeNull()
})

it("文本指标提供路由链接", () => {
  render(<MemoryRouter><MetricCard title="本月" valueText="31 天" href="/ledger" /></MemoryRouter>)
  screen.getByText("31 天")
  expect(screen.getByRole("link", { name: "本月" }).getAttribute("href")).toBe("/ledger")
})

const items = [
  { id: "a", label: "餐饮", valueCents: 4000, sharePct: 60 },
  { id: "b", label: "交通", valueCents: 2000 },
  { id: "c", label: "购物", valueCents: 0 },
  { id: "d", label: "退款", valueCents: -100 },
]

it("榜首占满条宽，非正值为零，展示占比优先采用传入值", () => {
  const onSelect = vi.fn()
  const { rerender } = render(<BarList items={items} allowModeToggle onSelect={onSelect} />)
  const widths = items.map(({ label }) => {
    const row = screen.getByRole("button", { name: new RegExp(label) })
    return row.querySelector<HTMLElement>("[aria-hidden]")?.style.width
  })
  expect(widths).toEqual(["100%", "50%", "0%", "0%"])
  fireEvent.click(screen.getByText("¥20.00"))
  expect(onSelect).toHaveBeenCalledWith(items[1])
  fireEvent.click(screen.getByText("占比"))
  screen.getByText("60.0%")
  screen.getByText("33.3%")
  rerender(<BarList items={items} allowModeToggle hidden />)
  expect(screen.getAllByText("••••")).toHaveLength(4)
  expect(screen.queryByText(/%|¥/)).toBeNull()
  fireEvent.click(screen.getByText("金额"))
  expect(screen.queryByText(/%|¥/)).toBeNull()
})

it("31 天格条区分空白、普通、高消费和未来，传回选中日", () => {
  const days = Array.from({ length: 31 }, (_, i) => ({
    day: i + 1, date: `2026-01-${String(i + 1).padStart(2, "0")}`,
    expenseCents: [0, 100, 500][i] ?? 0, selected: i === 1, future: i === 30,
  }))
  const onSelectDay = vi.fn()
  const { rerender } = render(<TipProvider><SpendingTracker days={days} onSelectDay={onSelectDay} /></TipProvider>)
  const cells = screen.getAllByRole("button")
  expect(cells).toHaveLength(31)
  expect(cells.slice(0, 3).map(cell => cell.style.backgroundColor)).toEqual(["var(--slot)", "var(--income)", "var(--warn)"])
  expect(cells[30].className).toContain("border-dashed")
  expect(cells[1].getAttribute("aria-pressed")).toBe("true")
  expect(cells[1].getAttribute("aria-label")).toContain("支出 ¥1.00")
  fireEvent.click(cells[2])
  expect(onSelectDay).toHaveBeenCalledWith(days[2])
  rerender(<TipProvider><SpendingTracker days={days} hidden /></TipProvider>)
  expect(screen.getAllByRole("img")[1].getAttribute("aria-label")).toContain("支出 •••• · 收入 ••••")
})

const flow = {
  sources: [{ id: "a", label: "工资" }],
  targets: [{ id: "a", label: "餐饮" }, { id: "b", label: "零钱" }],
  links: [
    { sourceId: "a", targetId: "a", valueCents: 99999 },
    { sourceId: "a", targetId: "b", valueCents: 1 },
  ],
  totalCents: 100000,
}

it("过滤悬空、零值与非数链路，保留一分钱的节点和有限路径", () => {
  const invalid = [
    { ...flow.links[0], sourceId: "missing" }, { ...flow.links[0], valueCents: 0 },
    { ...flow.links[0], valueCents: NaN },
  ]
  const result = buildGenericSankeyLayout({ ...flow, links: [...invalid, ...flow.links] })
  expect(result.totalCents).toBe(100000)
  expect(result.links).toHaveLength(2)
  expect(result.targets[1].h).toBeGreaterThanOrEqual(8)
  expect(result.links[1].path).not.toMatch(/NaN|Infinity/)
  expect(buildGenericSankeyLayout({ ...flow, links: invalid }).links).toEqual([])
})

it("无有效链路时显示空态", () => {
  render(<SankeyFlowCard {...flow} links={[]} emptyText="无流水" />)
  screen.getByText("无流水")
})

it("节点和丝带联动抬头，支持点击、键盘与隐私遮蔽", () => {
  const onSelectNode = vi.fn()
  const { rerender, container } = render(<SankeyFlowCard {...flow} onSelectNode={onSelectNode} />)
  screen.getByText("¥1,000.00")
  screen.getByText("<1%")
  const tiny = screen.getByRole("button", { name: "零钱" })
  fireEvent.mouseEnter(tiny)
  screen.getByText("¥0.01")
  screen.getByText("占总流量 <1%")
  expect(screen.getByRole("button", { name: "餐饮" }).getAttribute("opacity")).toBe("0.35")
  fireEvent.click(tiny)
  fireEvent.keyDown(tiny, { key: "Enter" })
  fireEvent.keyDown(tiny, { key: " " })
  expect(onSelectNode).toHaveBeenCalledTimes(3)
  expect(onSelectNode).toHaveBeenCalledWith(expect.objectContaining({ id: "b", valueCents: 1 }))
  fireEvent.mouseLeave(tiny)
  const link = screen.getByRole("img", { name: "工资 → 餐饮" })
  fireEvent.focus(link)
  screen.getByText("工资 → 餐饮")
  screen.getByText("¥999.99")
  rerender(<SankeyFlowCard {...flow} hidden />)
  expect(container.textContent).not.toMatch(/¥|%/)
  expect(screen.getAllByText("••••").length).toBeGreaterThan(0)
})
