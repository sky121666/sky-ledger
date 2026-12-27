// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { Command } from "cmdk"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults } from "./core"
import { ConfirmProvider, TipProvider } from "./components/ui"
import { RankList } from "./components/bento"
import { CommandPaletteGroups } from "./components/bento/CommandPaletteGroups"
import { categoryTint } from "./components/bento/chartPalette"
import * as bookSession from "./platform/bookSession"
import { AccountLogs } from "./features/accounts/AccountLogs"
import { TagAnalyticsCard } from "./features/analytics/TagAnalyticsCard"
import { CategoryBudgetGrid } from "./features/budgets/CategoryBudgetGrid"
import { LedgerRow } from "./features/ledger/LedgerRow"
import { TagChipPicker } from "./features/ledger/QuickEntryInputs"
import { AiProviderModal } from "./features/settings/AiProviderModal"
import { SettingsSummaryColumn } from "./features/settings/SettingsSummaryColumn"
import { RecentCard, SpendingCard } from "./features/workspace/PrimaryBentoCards"
import type { AIProvider, WidgetsBundle } from "./types/api"

function wrap(node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ user: 1, prefs: defaults, quick: vi.fn(), update: vi.fn() }}>
          <TipProvider><ConfirmProvider>{node}</ConfirmProvider></TipProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(false)
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("category_color 透传至 LedgerRow、预算、排行、首页卡片、账单流水与命令面板", async () => {
  client.setQueryData(["tags"], { items: [{ id: 1, name: "出差", color: "#2563eb" }, { id: 2, name: "日常" }] })
  client.setQueryData(["accounts/logs?account_id=1&page=1&page_size=20"], {
    total: 1, page: 1, page_size: 20,
    items: [{
      id: 1, account_id: 1, account_name: "储蓄卡", transaction_id: 9, type: "expense",
      delta_cents: -1200, balance_after_cents: 8800, occurred_on: "2026-12-01", remark: "咖啡",
      category_name: "饮品", category_icon: "coffee", category_color: "#e11d48", created_at: "2026-12-01T10:00:00Z",
    }],
  })
  const bundle: WidgetsBundle = {
    month: "2026-12", updated_at: "2026-12-01T00:00:00Z", today_expense_cents: 1200,
    month_income_cents: 0, month_expense_cents: 1200, month_balance_cents: -1200, tx_count: 1, savings_rate_bps: 0,
    budget: { spent_cents: 0, remaining_cents: 0, usage_percent: 0, month_progress_percent: 0, days_remaining: 30, daily_available_cents: 0, status: "unset" },
    sparkline_7d: [],
    top_categories: [{ category_id: 1, name: "饮品", icon: "coffee", category_color: "#7c3aed", amount_cents: 1200, percent: 100 }],
    recent_transactions: [{
      id: 9, type: "expense", amount_cents: 1200, occurred_on: "2026-12-01", remark: "咖啡",
      category_name: "饮品", category_icon: "coffee", category_color: "#059669", account_name: "储蓄卡", to_account_name: "",
    }],
    net_worth: { total_assets_cents: 0, total_liabilities_cents: 0, net_assets_cents: 0 },
    accounts_preview: [],
    alerts: { expiring_soon_count: 0, expired_count: 0, restock_count: 0, upcoming_bills_count: 0, upcoming_bills_cents: 0 },
  }

  expect(categoryTint({ category_id: 1, name: "餐饮", icon: "utensils", category_color: "#ea580c", amount_cents: 100, percent: 100 })).toBe("#ea580c")

  const { container } = wrap(
    <>
      <LedgerRow
        item={{
          id: 9, type: "expense", amount_cents: 1200, account_id: 1, account_name: "储蓄卡",
          to_account_id: null, to_account_name: "", category_id: 1, category_name: "饮品",
          category_icon: "coffee", category_color: "#ea580c", tags: ["出差", "日常"],
          occurred_on: "2026-12-01", remark: "拿铁", created_at: "", updated_at: "",
        }}
        checked={false} onToggle={vi.fn()} onEdit={vi.fn()}
      />
      <CategoryBudgetGrid
        month="2026-12" onEdit={vi.fn()} onAdd={vi.fn()}
        items={[{
          id: 1, category_id: 1, category_name: "饮品", category_icon: "coffee", category_color: "#d97706",
          limit_cents: 10000, spent_cents: 1200, remaining_cents: 8800, usage_percent: 12, status: "normal",
        }]}
      />
      <RankList rows={[{ category_id: 1, name: "饮品", icon: "coffee", category_color: "#0891b2", amount_cents: 1200, percent: 100 }]} />
      <SpendingCard data={bundle} />
      <RecentCard data={bundle} />
      <AccountLogs account={{ id: 1, name: "储蓄卡", type: "bank", icon: "landmark", initial_balance_cents: 0, balance_cents: 8800, credit_limit_cents: 0, note: "", is_archived: false, sort_order: 1 }} />
      <Command><Command.List>
        <CommandPaletteGroups
          accounts={[]} hideAmounts={false} aiEnabled={false} query="" onNavigate={vi.fn()}
          categories={[{ id: 1, name: "饮品", type: "expense", icon: "coffee", color: "#4f46e5", sort_order: 1, is_default: false }]}
        />
      </Command.List></Command>
    </>,
  )

  const tints = Array.from(container.querySelectorAll<HTMLElement>(".entity-icon"))
    .map((el) => el.style.getPropertyValue("--icon-tint"))
  expect(tints).toEqual(expect.arrayContaining(["#ea580c", "#d97706", "#0891b2", "#7c3aed", "#059669", "#e11d48", "#4f46e5"]))

  const coloredTag = screen.getByText("#出差").parentElement!
  expect(coloredTag.style.color).toBe("rgb(37, 99, 235)")
  expect(coloredTag.querySelector("span[aria-hidden]")).toBeTruthy()
  expect(screen.getByText("#日常").parentElement!.style.color).toBe("")
})

it("TagChipPicker 对自定义颜色标签渲染彩色圆点与染色胶囊，无色标签回退中性样式", () => {
  wrap(
    <TagChipPicker
      existingTags={[
        { id: 1, name: "出差", color: "#2563eb" },
        { id: 2, name: "聚餐", color: "#059669" },
        { id: 3, name: "日常" },
      ]}
      selected={["出差"]}
      onChange={vi.fn()}
    />,
  )
  const selectedBtn = screen.getByRole("button", { name: "#出差" })
  const suggestedColored = screen.getByRole("button", { name: "#聚餐" })
  const suggestedNeutral = screen.getByRole("button", { name: "#日常" })
  expect(selectedBtn.style.color).toBe("rgb(37, 99, 235)")
  expect(selectedBtn.querySelector("span[aria-hidden]")).toBeTruthy()
  expect(suggestedColored.style.color).toBe("rgb(5, 150, 105)")
  expect(suggestedColored.querySelector("span[aria-hidden]")).toBeTruthy()
  expect(suggestedNeutral.style.color).toBe("")
  expect(suggestedNeutral.querySelector("span[aria-hidden]")).toBeNull()
})

it.each([
  [[], "仅本地解析"],
  [[{ id: 1, name: "DeepSeek", is_default: true, is_vision: false }], "DeepSeek"],
  [[{ id: 1, name: "DeepSeek", is_default: true, is_vision: false }, { id: 2, name: "Qwen-VL", is_default: false, is_vision: true }], "DeepSeek + 视觉"],
  [[{ id: 1, name: "GPT-4o", is_default: true, is_vision: true }], "GPT-4o"],
  [[{ id: 2, name: "Qwen-VL", is_default: false, is_vision: true }], "Qwen-VL + 视觉"],
] as Array<[Array<Partial<AIProvider>>, string]>)("SettingsSummaryColumn 模型服务徽章展示为 %s -> %s", (rows, expected) => {
  client.setQueryData(["status"], { initialized: true, authenticated: true, user: { id: 1, username: "u", display_name: "U", created_at: "" } })
  client.setQueryData(["ai/providers"], { items: rows })
  wrap(<SettingsSummaryColumn onOpen={vi.fn()} />)
  expect(screen.getByText(expected)).toBeTruthy()
})

it("AiProviderModal 默认关闭允许发送账单内容并展示单行说明文案", () => {
  wrap(<AiProviderModal editor={{}} close={vi.fn()} />)
  const toggle = screen.getByRole("switch", { name: "允许发送账单内容" })
  expect(toggle.getAttribute("aria-checked")).toBe("false")
  expect(screen.getByText("开启后 AI 才能分析你输入的账单文本或截图")).toBeTruthy()
})

it("TagAnalyticsCard 渲染自定义标签颜色圆点与进度条", () => {
  client.setQueryData(["tags"], { items: [{ id: 1, name: "出差", color: "#0ea5e9" }] })
  client.setQueryData(["analytics/tags?period=month&value=2026-12&type=expense"], {
    total_cents: 5000,
    items: [{ tag: "出差", amount_cents: 5000, percent: 100, tx_count: 2 }],
  })
  wrap(<TagAnalyticsCard period="month" monthValue="2026-12" />)
  const link = screen.getByText("#出差").closest("a")!
  expect(link.querySelector("circle")?.getAttribute("fill")).toBe("#0ea5e9")
  expect(link.querySelector<HTMLElement>("[style]")?.style.backgroundColor).toBe("rgb(14, 165, 233)")
})
