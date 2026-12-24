// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as mount, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { MemoryRouter, useLocation } from "react-router-dom"
import { onlineManager, QueryClientProvider } from "@tanstack/react-query"
import { toast } from "sonner"
import * as inbox from "@/features/aiInbox"
import { AppContext, client, defaults } from "@/core"
import * as bridge from "@/platform/bridge"
import * as session from "@/platform/bookSession"
import type { WidgetId } from "@/types/api"
import { getWidgetSpan } from "./api"
import { WorkspaceQuickBar } from "./WorkspaceQuickBar"

function render(element: React.ReactElement) {
  if (!client.getQueryData(["templates"])) client.setQueryData(["templates"], { items: [] })
  return mount(<QueryClientProvider client={client}>{element}</QueryClientProvider>)
}

afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks() })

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
    ["借给小明 500", "建借条", "/tools/lendings?intent=lending"],
    ["手机 3600 分12期", "建分期", "/tools/installments?intent=plan"],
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
    expect(window.location.hash).toContain("#/tools/lendings?intent=lending&direction=borrowed")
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

it("模板最多六项，连点只记一笔，撤销使用返回的流水 ID", async () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, name: "咖啡" + i, amount_cents: 1850 }))
  client.setQueryData(["templates"], { items })
  const api = vi.spyOn(bridge, "api").mockImplementation(async path => path === "templates" ? { items } : { id: 89 })
  const success = vi.spyOn(toast, "success").mockReturnValue(1)
  render(<WorkspaceQuickBar />)
  const button = screen.getByRole("button", { name: /咖啡0/ })
  expect(button.textContent).toContain("¥18.50")
  expect(screen.queryByText("咖啡6")).toBeNull()
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(success).toHaveBeenCalled())
  expect(api.mock.calls.filter(([path]) => path.endsWith("/apply"))).toEqual([["templates/1/apply", "POST", {}]])
  const action = success.mock.calls[0][1]?.action
  if (!action || typeof action !== "object" || !("onClick" in action)) throw Error("缺少撤销")
  expect(action.label).toBe("撤销")
  await act(async () => { await action.onClick({} as React.MouseEvent<HTMLButtonElement>) })
  expect(api).toHaveBeenCalledWith("transactions/89", "DELETE")
  expect(api.mock.calls.filter(([path]) => path === "templates")).toHaveLength(2)
})

it("隐藏模板金额，成员不显示模板且不接收图片", () => {
  client.setQueryData(["templates"], { items: [{ id: 8, name: "早餐", amount_cents: 1200 }] })
  const view = render(<AppContext.Provider value={{ user: 7, prefs: { ...defaults, hide_amounts: true }, update: vi.fn(), quick: vi.fn() }}>
    <WorkspaceQuickBar />
  </AppContext.Provider>)
  expect(screen.getByRole("button", { name: /早餐/ }).textContent).toBe("早餐••••")
  view.unmount()
  vi.spyOn(session, "isBookMember").mockReturnValue(true)
  const enqueue = vi.spyOn(inbox, "enqueueAiReceipts").mockReturnValue(true)
  render(<WorkspaceQuickBar />)
  expect(screen.queryByText("早餐")).toBeNull()
  fireEvent.paste(window, { clipboardData: { files: [new File([], "a.png", { type: "image/png" })] } })
  expect(enqueue).not.toHaveBeenCalled()
})

it("粘贴图片按来源入队，保留普通文本，卸载后不处理", () => {
  const enqueue = vi.spyOn(inbox, "enqueueAiReceipts").mockReturnValue(true)
  const file = new File([], "a.png", { type: "image/png" })
  const items = [{ type: file.type, getAsFile: () => file }]
  const view = render(<AppContext.Provider value={{ user: 7, prefs: defaults, update: vi.fn(), quick: vi.fn() }}>
    <WorkspaceQuickBar />
  </AppContext.Provider>)
  const paste = (clipboardData: object) => fireEvent.paste(screen.getByRole("textbox"), { clipboardData })
  expect(paste({ items: [{ type: "text/plain" }] })).toBe(true)
  expect(paste({ items })).toBe(false)
  expect(paste({ items, files: [file] })).toBe(false)
  view.unmount()
  fireEvent.paste(window, { clipboardData: { items } })
  expect(enqueue.mock.calls).toEqual([[7, [file]], [7, [file]]])
})

it("离线不请求模板，恢复联网后显示", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [{ id: 1, name: "晚餐", amount_cents: 500 }] })
  onlineManager.setOnline(false)
  try {
    mount(<QueryClientProvider client={client}><WorkspaceQuickBar /></QueryClientProvider>)
    expect(api).not.toHaveBeenCalled()
  } finally {
    act(() => onlineManager.setOnline(true))
  }
  expect(await screen.findByText("晚餐")).toBeTruthy()
})

it("默认布局每行 5+7，同宽配对平分，最后落单独占一行", () => {
  expect(defaults.bento_widgets.map(getWidgetSpan)).toEqual([5, 7, 5, 7, 5, 7])
  const widgets: WidgetId[] = ["budget", "spending", "recent", "accounts", "savings_goals"]
  expect(widgets.map(getWidgetSpan)).toEqual([6, 6, 6, 6, 12])
})
