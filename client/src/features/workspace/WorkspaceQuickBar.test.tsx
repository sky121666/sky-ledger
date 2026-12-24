// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { MemoryRouter, useLocation } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import * as session from "@/platform/bookSession"
import { WorkspaceQuickBar } from "./WorkspaceQuickBar"

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it("本地预览支出，提交去空白的快记文本并清空，忽略空输入", () => {
  const quick = vi.fn()
  render(
    <AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick }}>
      <WorkspaceQuickBar />
    </AppContext.Provider>,
  )
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "快速记账" })
  fireEvent.change(input, { target: { value: "  午餐 38  " } })
  expect(screen.getByText("支出")).toBeTruthy()
  expect(screen.getByText("¥38.00")).toBeTruthy()
  expect(quick).not.toHaveBeenCalled()
  fireEvent.submit(input.form!)
  expect(quick).toHaveBeenCalledWith("午餐 38")
  expect(input.value).toBe("")
  expect(screen.queryByText("¥38.00")).toBeNull()
  expect(submit.disabled).toBe(true)
  fireEvent.submit(input.form!)
  expect(quick).toHaveBeenCalledTimes(1)
})

function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}

it("路由内创建借条、分期和入库，AA 保留快记入口", () => {
  const quick = vi.fn()
  render(
    <AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick }}>
      <MemoryRouter><WorkspaceQuickBar /><Location /></MemoryRouter>
    </AppContext.Provider>,
  )
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
  for (const [value, name, prefix] of [
    ["借给小明 500", "建借条", "/liabilities?intent=lending"],
    ["手机 3600 分12期", "建分期", "/liabilities?intent=plan"],
    ["入库 牛奶 3瓶", "去入库", "/inventory?intent=create"],
  ]) {
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByRole("button", { name }))
    expect(input.value).toBe("")
    expect(screen.getByTestId("location").textContent).toContain(prefix)
  }
  expect(quick).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "  聚餐 AA 50  " } })
  fireEvent.click(screen.getByRole("button", { name: "快速记账" }))
  expect(quick).toHaveBeenCalledWith("聚餐 AA 50")
})

it("路由外降级到 hash 并保留编码后的借入信息", () => {
  const previous = window.location.hash
  try {
    render(<WorkspaceQuickBar />)
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "快速记账输入" })
    fireEvent.change(input, { target: { value: "小王借我 12.34" } })
    fireEvent.submit(input.form!)
    expect(window.location.hash).toContain("#/liabilities?intent=lending&direction=borrowed")
    expect(new URLSearchParams(window.location.hash.split("?")[1]).get("counterparty")).toBe("小王")
    expect(input.value).toBe("")
  } finally { window.location.hash = previous }
})

it("首页查账按意图查询，隐藏金额与备注，支持重算和关闭", async () => {
  const quick = vi.fn()
  const question = "本月餐饮花了多少"
  const intent = { start_on: "2026-03-01", end_on: "2026-03-15", metric: "expense", keyword: "餐饮" }
  const api = vi.spyOn(bridge, "api").mockResolvedValueOnce({ source: "local", intent })
    .mockResolvedValueOnce({ amount_cents: 3825, tx_count: 1, items: [
      { id: 8, occurred_on: intent.start_on, remark: "秘密午餐", account_name: "工行", amount_cents: 3825 },
    ] })
  render(<AppContext.Provider value={{ user: 7, prefs: { ...defaults, hide_amounts: true }, update: vi.fn(), quick }}>
    <MemoryRouter><WorkspaceQuickBar /></MemoryRouter>
  </AppContext.Provider>)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: question } })
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  expect(await screen.findByText("共 1 笔")).toBeTruthy()
  expect(screen.queryByText("本地速查")).toBeNull()
  expect(api.mock.calls).toEqual([
    ["ai/insight-intent", "POST", { question, use_ai: false }], ["analytics/insights/query", "POST", intent],
  ])
  expect(quick).not.toHaveBeenCalled()
  const card = screen.getByLabelText("AI 查账结果")
  fireEvent.click(screen.getByText("展开 1 条命中明细"))
  expect(card.textContent).toContain("已隐藏备注")
  expect(card.textContent).not.toMatch(/餐饮|秘密午餐|38\.25/)
  expect(screen.getAllByText("••••")).toHaveLength(2)
  let resolve!: (value: unknown) => void
  api.mockResolvedValueOnce({ source: "ai", intent }).mockReturnValueOnce(new Promise(done => { resolve = done }))
  await act(async () => { fireEvent.click(screen.getByText("AI 深度重算")) })
  expect(api).toHaveBeenNthCalledWith(3, "ai/insight-intent", "POST", { question, use_ai: true })
  api.mockRejectedValueOnce(Error("查账失败")).mockResolvedValueOnce({ source: "local", intent })
    .mockResolvedValueOnce({ amount_cents: 2000, tx_count: 2, items: [] })
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "查一下打车" } })
  fireEvent.click(screen.getByRole("button", { name: "查账" }))
  fireEvent.click(await screen.findByText("重试"))
  expect(await screen.findByText("共 2 笔")).toBeTruthy()
  await act(async () => resolve({ amount_cents: 3825, tx_count: 1, items: [] }))
  expect(screen.getByText("共 2 笔")).toBeTruthy()
  fireEvent.click(screen.getByLabelText("关闭查账结果"))
  expect(screen.queryByLabelText("AI 查账结果")).toBeNull()
})

it("成员查账文本回退快记", () => {
  vi.spyOn(session, "isBookMember").mockReturnValue(true)
  const quick = vi.fn()
  const api = vi.spyOn(bridge, "api")
  render(<AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick }}>
    <WorkspaceQuickBar />
  </AppContext.Provider>)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "查一下打车" } })
  fireEvent.click(screen.getByRole("button", { name: "快速记账" }))
  expect(quick).toHaveBeenCalledWith("查一下打车")
  expect(api).not.toHaveBeenCalled()
})
