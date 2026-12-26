// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import * as session from "@/platform/bookSession"
import * as bridge from "@/platform/bridge"
import { AiProactivePanel } from "./AiProactivePanel"
import { askLedgerQuick, useProactiveDigest } from "./proactiveDigest"
import { parseSmartIntent, predictSmartChips } from "./smartRouter"

const month = "2026-03"
const scope = "sky_ai_digest_v1:7:main:" + month
const cache = new QueryClient()
afterEach(() => {
  cleanup()
  cache.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

it("查账先于日期数字，保留普通交易、显式金额及分期", () => {
  for (const raw of ["本月餐饮花了多少", "查一下打车", "近30天开销？"]) {
    const intent = parseSmartIntent(raw, "")
    expect(intent).toEqual({ kind: "ask", question: raw.replace("查一下", ""), raw })
    expect(predictSmartChips(intent, false).map(c => c.label)).toEqual(["AI 查账", "回车速答"])
  }
  expect(parseSmartIntent("午餐 38", "")?.kind).toBe("transaction")
  expect(parseSmartIntent("午餐总计 38元", "")?.kind).toBe("transaction")
  expect(parseSmartIntent("手机 3600 分12期", "")?.kind).toBe("installment")
})

function Panel({ enabled = true, count = 1 }: { enabled?: boolean; count?: number }) {
  const digest = useProactiveDigest({ user: 7, month, enabled, expiringHintCount: count })
  return <AiProactivePanel digest={digest} month={month} />
}

function tree(hidden = false, enabled = true, count = 1) {
  return (
    <QueryClientProvider client={cache}>
      <AppContext.Provider value={{ user: 7, prefs: { ...defaults, hide_amounts: hidden }, update: vi.fn(), quick: vi.fn() }}>
        <MemoryRouter><Panel enabled={enabled} count={count} /></MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>
  )
}

const candidate = { name: "云存储", amount_cents: 1250, frequency: "monthly", anchor_on: "2026-01-08" }
function mockData() {
  const transaction = { id: 48, amount_cents: 8900, occurred_on: "2026-03-01", remark: "私密消费" }
  const rows: Record<string, unknown> = {
    "rules/preview": { items: [{ id: 5, updated_at: "v1", preview_token: "token", remark: "私密早餐", category_name: "餐饮" }] },
    "budgets/plans/candidates": { items: [candidate] },
    "inventory?tab=expiring": { items: [
      { id: 9, name: "感冒药", is_medicine: true, urgency_status: "expiring_soon", earliest_expiry: "2026-03-04" },
      { id: 10, name: "未临期", urgency_status: "future" },
    ] },
    ["analytics/insights?month=" + month]: {
      alerts: [
        { kind: "duplicate", transaction: { ...transaction, id: 49, remark: "不应出现" } },
        { kind: "large", transaction }, { kind: "price_rise", transaction: { ...transaction, id: 50 } },
      ],
      categories: [{ category_id: 4, name: "交通", limit_cents: 300, expense_cents: 480 }],
    },
  }
  return vi.spyOn(bridge, "api").mockImplementation(async (path, method) => {
    if (method === "POST") {
      const target = path === "rules/apply" ? "rules/preview"
        : path.startsWith("inventory/") ? "inventory?tab=expiring" : "budgets/plans/candidates"
      rows[target] = { items: [] }
      return {}
    }
    return rows[path] ?? { items: [] }
  })
}

it("归类携带版本和预览令牌，纳管保留整数分，药箱延后后刷新", async () => {
  const api = mockData()
  render(tree())
  fireEvent.click(await screen.findByRole("button", { name: "一键归类" }))
  await waitFor(() => expect(screen.queryByText("1 笔流水可归类")).toBeNull())
  expect(api).toHaveBeenCalledWith("rules/apply", "POST", {
    confirm: true, items: [{ id: 5, base_updated_at: "v1", preview_token: "token" }],
  })
  fireEvent.click(await screen.findByRole("button", { name: "纳管订阅" }))
  await waitFor(() => expect(screen.queryByText("可能的订阅")).toBeNull())
  expect(api).toHaveBeenCalledWith("budgets/plans/subscriptions", "POST", {
    ...candidate, client_key: expect.stringMatching(/^ai-sub-/), reminder_days: 3, status: "active",
  })
  fireEvent.click(await screen.findByRole("button", { name: "延后 24h" }))
  await waitFor(() => expect(screen.queryByText("药品即将到期")).toBeNull())
  expect(api).toHaveBeenCalledWith("inventory/items/9/snooze", "POST", { hours: 24 })
})

it("跳过重复与未临期，金额与摘要遮蔽，原地已核对后重挂载仍生效", async () => {
  mockData()
  const view = render(tree())
  const title = await screen.findByText("大额支出")
  expect(screen.getAllByRole("button", { name: "已核对" })).toHaveLength(3)
  expect(screen.getAllByRole("link", { name: "查看" }).map(a => a.getAttribute("href"))).toEqual([
    "/tools/history?tx=48", "/tools/history?tx=50", "/budgets?month=2026-03",
  ])
  expect(screen.getByText("¥1.80")).toBeTruthy()
  expect(view.container.textContent).not.toMatch(/不应出现|未临期/)
  fireEvent.click(within(title.closest("article")!).getByRole("button", { name: "已核对" }))
  expect(JSON.parse(localStorage.getItem(scope)!)).toEqual(["alert:large:48"])
  view.unmount()
  const next = render(tree(true))
  expect(screen.queryByText("大额支出")).toBeNull()
  expect(screen.getAllByText("••••")).toHaveLength(3)
  expect(next.container.textContent).not.toMatch(/私密|云存储|感冒药|¥/)
  next.rerender(tree(false, false))
  expect(next.container.textContent).toBe("")
})

it("无临期提示跳过库存，兼容空列表响应", async () => {
  const api = vi.spyOn(bridge, "api").mockResolvedValue({ items: [] })
  const view = render(tree(false, true, 0))
  await waitFor(() => expect(cache.isFetching()).toBe(0))
  expect(api).toHaveBeenCalledTimes(3)
  expect(api).not.toHaveBeenCalledWith("inventory?tab=expiring")
  expect(view.container.textContent).toBe("")
})

it("成员不请求所有者接口", async () => {
  vi.spyOn(session, "isBookMember").mockReturnValue(true)
  const api = mockData()
  const view = render(tree())
  await expect(askLedgerQuick("本月开销")).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
  expect(view.container.textContent).toBe("")
})
