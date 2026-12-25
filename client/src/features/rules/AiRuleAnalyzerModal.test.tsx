// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { Tag } from "lucide-react"
import { resolveIcon } from "@/components/bento/EntityIcon"
import { AppContext, client, defaults } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import * as bookSession from "@/platform/bookSession"
import { setActiveSyncUser } from "@/platform/bridge"
import { AiAutomationCard } from "@/features/settings/AiAutomationCard"
import { AiRuleAnalyzerModal } from "./AiRuleAnalyzerModal"
import { Tool } from "./tool"

const categories = [
  { id: 1, name: "餐饮", type: "expense" as const, icon: "utensils", sort_order: 1, is_default: true },
  { id: 3, name: "购物", type: "expense" as const, icon: "shopping-bag", sort_order: 2, is_default: true },
  { id: 4, name: "工资", type: "income" as const, icon: "briefcase", sort_order: 3, is_default: true },
]

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(false)
})

afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("弹窗内修改关键词并将新建分类改为已有分类后按新值提交，按需走 AI 且失效全部分类与预览缓存", async () => {
  let analyzeBody: Record<string, unknown> | undefined
  let appliedBody: Record<string, unknown> | undefined
  client.setQueryData(["categories?type=expense"], { items: categories.filter((c) => c.type === "expense") })
  client.setQueryData(["categories?type=income"], { items: categories.filter((c) => c.type === "income") })
  client.setQueryData(["rules/preview"], { items: [] })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/v1/ai/analyze-rules") {
      analyzeBody = JSON.parse(String(init.body))
      return Response.json({
      source: "local", analyzed_transactions: 8, uncategorized_count: 2,
      proposals: [{
        pattern: "顺丰速运", field: "merchant", mode: "contains", type: "expense",
        category_id: 0, category_name: "快递物流",
        new_category: { name: "快递物流", icon: "package", type: "expense" },
        confidence: 0.85, reason: "匹配快递物流关键词",
        matched_uncategorized_count: 2, matched_total_count: 2, sample_remarks: ["顺丰速运"],
      }],
      })
    }
    if (url === "/api/v1/rules/ai-apply") {
      appliedBody = JSON.parse(String(init.body))
      return Response.json({ created_categories: 0, created_rules: 1, classified_transactions: 2 })
    }
    return Response.json({ items: [] })
  }))
  const close = vi.fn()
  const onApplied = vi.fn()
  render(
    <MemoryRouter><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, ai_auto_classify: false, ai_auto_create_category: true, ai_auto_create_rules: true }, user: 1, update: vi.fn(), quick: vi.fn() }}>
        <AiRuleAnalyzerModal categories={categories} close={close} onApplied={onApplied} />
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  const input = await screen.findByLabelText("编辑关键词 顺丰速运")
  expect(analyzeBody).toEqual({ use_ai: true, allow_create_category: true })
  fireEvent.change(input, { target: { value: "顺" } })
  expect(screen.getByRole("button", { name: "一键应用（1）" }).hasAttribute("disabled")).toBe(true)
  fireEvent.change(input, { target: { value: " 顺丰 " } })
  fireEvent.change(screen.getByLabelText("目标分类 顺丰速运"), { target: { value: "3" } })
  fireEvent.click(screen.getByRole("button", { name: "一键应用（1）" }))
  await waitFor(() => expect(appliedBody).toEqual({
    create_categories: false,
    create_rules: true,
    apply_to_uncategorized: true,
    items: [{
      pattern: "顺丰", field: "merchant", mode: "contains", type: "expense",
      category_id: 3, priority: 100,
    }],
  }))
  expect(client.getQueryState(["categories?type=expense"])?.isInvalidated).toBe(true)
  expect(client.getQueryState(["categories?type=income"])?.isInvalidated).toBe(true)
  expect(client.getQueryState(["rules/preview"])?.isInvalidated).toBe(true)
  expect(onApplied).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
})

it("共享账本成员隐藏 AI 分析归类入口并禁用 AI 自动化开关", async () => {
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/v1/categories") return Response.json({ items: categories })
    if (url === "/api/v1/rules") return Response.json({ items: [] })
    return Response.json({ items: [] })
  }))
  render(
    <MemoryRouter initialEntries={["/tools/rules"]}><QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: defaults, user: 1, update: vi.fn(), quick: vi.fn() }}>
        <ConfirmProvider><Tool /><AiAutomationCard /></ConfirmProvider>
      </AppContext.Provider>
    </QueryClientProvider></MemoryRouter>,
  )
  await screen.findByText("AI 自动化")
  expect(screen.queryByRole("button", { name: "AI 分析归类" })).toBeNull()
  expect(screen.queryByRole("link", { name: /前往 AI 分析归类/ })).toBeNull()
  expect(screen.getByText("仅账本所有者可修改 AI 自动化与规则")).toBeTruthy()
  for (const label of ["AI 自动分析归类", "允许 AI 自动创建分类", "自动沉淀商户规则"]) {
    expect(screen.getByRole("switch", { name: label }).hasAttribute("disabled")).toBe(true)
  }
})

it("EntityIcon 已支持 package、tv 与 sparkles 图标而不退回 Tag", () => {
  for (const name of ["package", "tv", "sparkles"]) {
    expect(resolveIcon(name)).not.toBe(Tag)
  }
})
