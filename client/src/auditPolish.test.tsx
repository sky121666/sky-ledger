// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults } from "./core"
import { DuplicateSuspectBanner } from "./features/ledger/DuplicateSuspectBanner"
import { DuplicateIgnoreRulesCard } from "./features/settings/DuplicateIgnoreRulesCard"
import { NotificationLogsCard } from "./features/settings/NotificationLogsCard"

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function mount(view: ReactNode, hidden = false) {
  return render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 1, prefs: { ...defaults, hide_amounts: hidden }, quick: vi.fn(), update: vi.fn() }}>
        {view}
      </AppContext.Provider>
    </QueryClientProvider>,
  )
}

const rulesPath = "transactions/duplicate-ignore-rules"
const rule = { id: 7, type: "expense", amount_cents: 3189, remark: "早餐", account_name: "现金", account_id: 2 }

it("不再提醒同类时提交 ignore_rule 并刷新疑似项和规则", async () => {
  let resolved = false
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      resolved = true
      return Response.json({ ok: true })
    }
    return Response.json({ items: resolved ? [] : [{ transaction: rule, original: { ...rule, id: 2 }, reason: "金额相同" }] })
  })
  vi.stubGlobal("fetch", fetch)
  client.setQueryData([rulesPath], { items: [] })
  mount(<DuplicateSuspectBanner />)
  fireEvent.click(await screen.findByRole("button", { name: "不再提醒同类" }))
  await waitFor(() => expect(screen.queryByText("不再提醒同类")).toBeNull())
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/transactions\/7\/resolve-duplicate$/),
    expect.objectContaining({ method: "POST", body: JSON.stringify({ action: "ignore_rule" }) }))
  expect(client.getQueryState([rulesPath])?.isInvalidated).toBe(true)
})

it("展示忽略规则并通过 DELETE 恢复提醒", async () => {
  let restored = false
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      restored = true
      return Response.json({ ok: true })
    }
    return Response.json({ items: restored ? [] : [rule] })
  })
  vi.stubGlobal("fetch", fetch)
  mount(<DuplicateIgnoreRulesCard />)
  expect(await screen.findByText("备注匹配：早餐")).toBeTruthy()
  expect(screen.getByText("支出")).toBeTruthy()
  expect(screen.getByText("¥31.89")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "恢复提醒" }))
  expect(await screen.findByText("暂无忽略的重复提醒规则")).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining(rulesPath + "/7"), expect.objectContaining({ method: "DELETE" }))
})

it("无备注时显示账户且遵守隐藏金额偏好", () => {
  client.setQueryData([rulesPath], { items: [{ ...rule, remark: "" }] })
  mount(<DuplicateIgnoreRulesCard />, true)
  expect(screen.getByText("同账户无备注：现金")).toBeTruthy()
  expect(screen.getByText("****")).toBeTruthy()
  expect(document.body.textContent).not.toContain("31.89")
})

it("默认显示十条推送记录，可展开、收起和按失败状态查询", async () => {
  const logs = Array.from({ length: 12 }, (_, id) => ({
    id, title: `推送第${id + 1}条`, created_at: "2026-06-01T12:00:00", status: id === 11 ? "failed" : "sent",
  }))
  const fetch = vi.fn(async (url: string) => Response.json({ items: url.includes("status=failed") ? logs.slice(-1) : logs }))
  vi.stubGlobal("fetch", fetch)
  mount(<NotificationLogsCard />)
  const count = () => screen.getAllByText(/^推送第/).length
  const more = await screen.findByText("展开更多（共 12 条）")
  expect(fetch.mock.calls[0][0]).toMatch(/notifications\/logs\?limit=100$/)
  expect(count()).toBe(10)
  fireEvent.click(more)
  expect(count()).toBe(12)
  fireEvent.click(screen.getByText("收起"))
  expect(count()).toBe(10)
  fireEvent.click(screen.getByRole("button", { name: "失败" }))
  expect(await screen.findByText("推送第12条")).toBeTruthy()
  expect(count()).toBe(1)
  expect(fetch.mock.calls.at(-1)?.[0]).toContain("notifications/logs?limit=100&status=failed")
})
