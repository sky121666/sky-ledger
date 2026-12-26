// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, client, defaults } from "@/core"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import * as bookSession from "@/platform/bookSession"
import { setActiveSyncUser } from "@/platform/bridge"
import { ToolHub } from "@/tools/ToolHub"
import { Tool as RulesPage } from "@/features/rules/tool"
import { Quick } from "@/features/ledger/QuickEntryModal"
import { WorkspaceQuickBar } from "@/features/workspace/WorkspaceQuickBar"
import { WorkspaceTasks } from "@/features/workspace/WorkspaceTasks"
import { Settings } from "./Page"

vi.mock("@/tools/modules", () => {
  const keys = [
    "liabilities/tool", "ledger/tool", "rules/tool", "plans/index", "insights/index",
    "history/index", "assets/index", "bank/index", "cards/index", "splits/index",
    "sharing/index", "remote/index", "books/tool", "devices/index", "shopping/index", "settings/tool",
  ]
  return {
    modules: Object.fromEntries(keys.map((path) => [`../features/${path}.ts`, vi.fn(async () => ({}))])),
  }
})

vi.mock("./AiProviderCard", () => ({ AiProviderCard: () => <div>外部模型卡片</div> }))
vi.mock("./AiAutomationCard", () => ({ AiAutomationCard: () => <div>AI 自动化卡片</div> }))
vi.mock("./DataBackupCard", () => ({ DataBackupCard: () => null }))

vi.mock("@/features/aiInbox", async (original) => ({
  ...await original<typeof import("@/features/aiInbox")>(),
  useAiInbox: () => ({
    items: [{ id: "q1", status: "ready", text: "小票", draft: { type: "expense", amount_cents: 1000, occurred_on: "2026-12-25", remark: "咖啡", confidence: 0.9 } }],
    runningCount: 0, cleanReadyIds: [], failedCount: 0,
  }),
  useProactiveDigest: () => ({
    items: [{ key: "rules", kind: "rules", count: 1, title: "1 笔流水可归类", sub: "咖啡", actionLabel: "一键归类" }],
    busyKey: undefined, dismiss: vi.fn(), runAction: vi.fn(),
  }),
}))

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(false)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/v1/accounts") return Response.json({ items: [{ id: 1, name: "现金", type: "cash", icon: "wallet", initial_balance_cents: 0, balance_cents: 10000, credit_limit_cents: 0, note: "", is_archived: false, sort_order: 1 }] })
    if (url.startsWith("/api/v1/categories")) return Response.json({ items: [{ id: 1, name: "餐饮", type: "expense", icon: "utensils", sort_order: 1, is_default: true }] })
    return Response.json({ items: [] })
  }))
})

afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("AI 设置页独立总开关控制外部模型与自动化卡片显示", () => {
  const update = vi.fn()
  const { rerender } = render(
    <MemoryRouter initialEntries={["/settings"]}><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_enabled: true }, user: 1, update, quick: vi.fn() }}>
        <Settings />
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  expect(screen.getByRole("button", { name: /模型服务/ })).toBeTruthy()
  expect(screen.getByRole("button", { name: /自动归类/ })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /模型服务/ }))
  expect(screen.getByRole("dialog", { name: "模型服务" })).toBeTruthy()
  expect(screen.getByText("外部模型卡片")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  fireEvent.click(screen.getByRole("switch", { name: "启用 AI 功能" }))
  expect(update).toHaveBeenCalledWith({ ai_enabled: false })

  rerender(
    <MemoryRouter initialEntries={["/settings"]}><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_enabled: false }, user: 1, update, quick: vi.fn() }}>
        <Settings />
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  expect(screen.queryByRole("button", { name: /模型服务/ })).toBeNull()
  expect(screen.queryByRole("button", { name: /自动归类/ })).toBeNull()
  expect(screen.queryByText("外部模型卡片")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "AI 功能总开关说明" }))
  expect(screen.getByText(/关闭后将隐藏全站 AI 入口/)).toBeTruthy()
})

it("关闭 AI 总开关后隐藏 AI 入口与待确认，保留手填小票与非 AI 本地整理提醒", async () => {
  const { unmount } = render(
    <MemoryRouter initialEntries={["/tools"]}><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_enabled: false }, user: 1, update: vi.fn(), quick: vi.fn() }}>
        <TipProvider><ConfirmProvider>
          <ToolHub />
          <RulesPage />
          <WorkspaceQuickBar />
          <WorkspaceTasks current />
        </ConfirmProvider></TipProvider>
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  await screen.findByText("常用功能")
  expect(screen.getByText("找到 13 项功能")).toBeTruthy()
  expect(screen.queryByText("智能查账")).toBeNull()
  expect(screen.queryByText("小票商品识别")).toBeNull()
  expect(screen.queryByRole("button", { name: "AI 分析归类" })).toBeNull()
  expect(screen.queryByRole("button", { name: "批量小票后台识图" })).toBeNull()
  expect(screen.queryByText(/AI 待确认/)).toBeNull()
  expect(screen.getByRole("button", { name: /待处理提醒 1 项/ })).toBeTruthy()
  unmount()

  render(
    <MemoryRouter><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_enabled: false }, user: 1, update: vi.fn(), quick: vi.fn() }}>
        <TipProvider><ConfirmProvider>
          <Quick close={vi.fn()} initialAiOpen prefillText="午饭 20" />
        </ConfirmProvider></TipProvider>
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  await screen.findByRole("dialog")
  expect(screen.queryByRole("button", { name: /AI 一句话 \/ 小票识别/ })).toBeNull()
  expect(screen.queryByLabelText("上传小票")).toBeNull()
})

it("通过 /settings?focus=ai 进入设置页时滚动、聚焦并高亮 AI 总开关", () => {
  const scrollIntoView = vi.fn()
  HTMLElement.prototype.scrollIntoView = scrollIntoView
  render(
    <MemoryRouter initialEntries={["/settings?focus=ai"]}><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_enabled: false }, user: 1, update: vi.fn(), quick: vi.fn() }}>
        <Settings />
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  const toggle = screen.getByRole("switch", { name: "启用 AI 功能" })
  expect(document.activeElement).toBe(toggle)
  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  expect(toggle.closest('[data-ai-focus="true"]')).toBeTruthy()
})
