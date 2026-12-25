// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Link, MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { Settings } from "./Page"

vi.mock("./AiProviderCard", () => ({ AiProviderCard: () => null }))
vi.mock("./AiAutomationCard", () => ({ AiAutomationCard: () => null }))
vi.mock("./WebhookTokenCard", () => ({ WebhookTokenCard: () => <div>令牌管理</div> }))
vi.mock("./DataBackupCard", () => ({ DataBackupCard: () => <div>备份与恢复</div> }))
vi.mock("./DuplicateIgnoreRulesCard", () => ({ DuplicateIgnoreRulesCard: () => null }))
vi.mock("./AppearanceBentoCard", () => ({ AppearanceBentoCard: () => null }))

vi.mock("./ExtensionsTab", () => ({
  EmbeddedSettingTool: () => null,
  ExtensionsPanel: () => <a href="#/tools">功能中心</a>,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// jsdom 不计算布局。每项宽 100、间隔 10，分组栏在页面左侧留白 40。
function mockLayout(width = 320) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.firstElementChild?.getAttribute("role") === "tablist") return new DOMRect(40, 100, width, 36)
    if (this.getAttribute("role") === "tab") {
      const list = this.parentElement!
      const index = Array.from(list.children).indexOf(this)
      return new DOMRect(40 + index * 110 - list.parentElement!.scrollLeft, 100, 100, 36)
    }
    return new DOMRect()
  })
}

function settings(key: number) {
  return (
    <MemoryRouter initialEntries={["/settings?tab=data"]}>
      <a href="#outside">外链</a>
      <Settings key={key} />
    </MemoryRouter>
  )
}

const row = () => screen.getByRole("tablist", { name: "设置分组" }).parentElement!
const backup = () => screen.getByRole("tab", { name: "数据与备份", selected: true })

it("直接打开备份及恢复后重新挂载时，当前分组完整可见", () => {
  mockLayout()
  const view = render(settings(1))
  const checkVisible = () => {
    expect(screen.getByText("备份与恢复")).toBeTruthy()
    const item = backup().getBoundingClientRect()
    const viewport = row().getBoundingClientRect()
    expect(item.left).toBeGreaterThanOrEqual(viewport.left)
    expect(item.right).toBeLessThanOrEqual(viewport.right)
    expect(document.activeElement).toBe(document.body)
  }
  checkVisible()
  view.rerender(settings(2))
  checkVisible()
})

it("切换分组只修正横向遮挡，不抢焦点或重排已经可见的选项", () => {
  mockLayout()
  render(settings(1))
  const viewport = row()
  viewport.scrollLeft = 55
  viewport.scrollTop = 13
  const link = screen.getByRole("link", { name: "外链" })
  link.focus()
  const appearance = screen.getByRole("tab", { name: "外观与显示" })
  fireEvent.click(appearance)
  expect(appearance.getBoundingClientRect().left).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().left)
  viewport.scrollLeft = 260
  fireEvent.click(screen.getByRole("tab", { name: "数据与备份" }))
  expect(backup()).toBeTruthy()
  expect(viewport.scrollLeft).toBe(260)
  expect(viewport.scrollTop).toBe(13)
  expect(document.activeElement).toBe(link)
})

it("桌面端隐藏分组栏时不滚动", () => {
  mockLayout(0)
  render(settings(1))
  expect(row().scrollLeft).toBe(0)
})

it("切换到扩展模块后显示功能中心入口", () => {
  render(settings(1))
  expect(screen.queryByRole("link", { name: "功能中心" })).toBeNull()
  fireEvent.click(screen.getByRole("tab", { name: "扩展模块" }))
  expect(screen.getByRole("link", { name: "功能中心" }).getAttribute("href")).toBe("#/tools")
})

it("快捷 Webhook 旧链接在首次打开和从 AI 设置动态跳转时都展开令牌管理", () => {
  render(
    <MemoryRouter initialEntries={["/settings?tab=webhooks"]}>
      <Link to="/settings?tab=webhooks">打开旧链接</Link>
      <Settings />
    </MemoryRouter>,
  )
  const checkOpen = () => {
    expect(screen.getByRole("tab", { name: "AI 设置", selected: true })).toBeTruthy()
    expect(screen.getByRole("button", { name: /快捷 Webhook/, expanded: true })).toBeTruthy()
    expect(screen.getByText("令牌管理").closest("[hidden]")).toBeNull()
  }
  checkOpen()
  fireEvent.click(screen.getByRole("tab", { name: "AI 设置" }))
  fireEvent.click(screen.getByRole("button", { name: /快捷 Webhook/ }))
  expect(screen.getByRole("button", { name: /快捷 Webhook/, expanded: false })).toBeTruthy()
  fireEvent.click(screen.getByRole("link", { name: "打开旧链接" }))
  checkOpen()
})

it("消息通知旧链接在零渠道时仅显示一张添加引导卡片", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const fetch = vi.fn(async () => Response.json({ items: [] }))
  vi.stubGlobal("fetch", fetch)
  render(
    <MemoryRouter initialEntries={["/settings?tab=notifications"]}>
      <QueryClientProvider client={client}><Settings /></QueryClientProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(client.getQueryData(["notifications/channels"])).toEqual({ items: [] }))
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.getAllByText("通知渠道")).toHaveLength(1)
  expect(screen.getByLabelText("添加通知渠道")).toBeTruthy()
  expect(screen.queryByText("立即推送")).toBeNull()
  expect(screen.queryByText("已绑定通道")).toBeNull()
  expect(screen.queryByText("推送记录")).toBeNull()
})
