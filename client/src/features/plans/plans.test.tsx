// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults, todayISO } from "@/core"
import { GoalsTool, SubscriptionsTool } from "./index"

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function open(pathname: string, reads: Record<string, unknown>, save: (path: string, body: Record<string, unknown>) => Response, hidden = false) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const writes: unknown[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^\/api\/v1\/budgets\/plans\//, "")
    if (init.method === "GET") return Response.json(reads[path] ?? { items: [] })
    const body = JSON.parse(String(init.body))
    writes.push([path, init.method, body])
    return save(path, body)
  }))
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, quick: vi.fn(), update: vi.fn() }}>
        <MemoryRouter initialEntries={[`/tools/${pathname}`]}>
          <ConfirmProvider>
            <Routes>
              <Route path="/tools/goals" element={<GoalsTool />} />
              <Route path="/tools/subscriptions" element={<SubscriptionsTool />} />
              <Route path="/tools/recurring" element={<SubscriptionsTool />} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  return writes
}

it.each([
  ["goals", "储蓄目标"],
  ["subscriptions", "订阅管理"],
])("独立入口 %s 显示%s", (path, name) => {
  open(path, {}, () => Response.json({}))
  expect(screen.getByRole("heading", { name, level: 1 })).toBeTruthy()
})

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

it("新建目标、输入精确分、完成后撤回并重新开放目标", async () => {
  const reads: Record<string, unknown> = {}
  const goal = { id: 8, name: "旅行", target_cents: 2029, due_on: "", version: 1, entries: [], saved_cents: 0, completed: false }
  const writes = open("goals", reads, (path, body) => {
    const done = path.endsWith("entries")
    reads.goals = { items: [path === "goals" ? goal : {
      ...goal, version: done ? 2 : 3, saved_cents: done ? 2029 : 0, completed: done,
      entries: [{ id: 9, amount_cents: 2029, occurred_on: todayISO(), note: body.note, revoked: !done }],
    }] }
    return Response.json({ ok: true })
  })
  fireEvent.click(await screen.findByRole("button", { name: "新建目标" }))
  fill("目标名称", "旅行")
  fill("目标金额（元）", "20.29")
  click("保存")
  fireEvent.click(await screen.findByRole("button", { name: "记录存入" }))
  fill("存入金额（元）", "20.30")
  click("保存")
  await screen.findByText("存入金额超过目标剩余金额")
  expect(writes).toHaveLength(1)
  fill("存入金额（元）", "20.29")
  fill("备注（选填）", "节余")
  click("保存")
  await screen.findByText("已完成")
  fireEvent.click(screen.getByText(/存入记录/))
  click("撤回")
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "撤回" }))
  await screen.findByText("已撤回")
  expect(screen.getByRole("button", { name: "记录存入" })).toBeTruthy()
  expect(writes).toEqual([
    ["goals", "POST", { name: "旅行", target_cents: 2029, due_on: "", client_key: expect.any(String) }],
    ["goals/8/entries", "POST", { amount_cents: 2029, occurred_on: todayISO(), note: "节余", version: 1, client_key: expect.any(String) }],
    ["goals/8/revoke", "POST", { entry_id: 9, version: 2 }],
  ])
})

it("历史候选需手动核对；提醒、暂停、恢复和取消不生成流水", async () => {
  const seed = { name: "阅读会员", frequency: "monthly", amount_cents: 2200, anchor_on: "2024-01-31" }
  const reads: Record<string, unknown> = { candidates: { items: [{ ...seed, last_on: "2024-02-29", next_on: "2024-03-31" }] } }
  let version = 0
  const writes = open("subscriptions", reads, (_, body) => {
    const on = body.status === "active"
    reads.subscriptions = { today: "2024-03-31", items: [{
      ...body, id: 5, remind: on, has_recurring: false, next_on: on ? "2024-03-31" : "", version: ++version,
    }] }
    reads.candidates = { items: [] }
    return Response.json({ ok: true })
  })
  fireEvent.click(await screen.findByRole("button", { name: "核对并添加" }))
  expect(writes).toEqual([])
  expect(screen.getByDisplayValue("22.00")).toBeTruthy()
  click("保存")
  await screen.findByText("今天续费")
  click("编辑")
  fill("每期金额（元）", "23.49")
  click("保存")
  await screen.findByText("¥23.49")
  click("暂停")
  await screen.findByText("已暂停")
  expect(screen.queryByText("今天续费")).toBeNull()
  click("恢复")
  await screen.findByText("今天续费")
  click("取消提醒")
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "取消提醒" }))
  await screen.findByText("已取消")
  expect(writes).toEqual([
    ["subscriptions", "POST", { ...seed, status: "active", client_key: expect.any(String), reminder_days: 3 }],
    ...["active", "paused", "active", "cancelled"].map((status, i) => [
      "subscriptions/5", "PUT", { ...seed, version: i + 1, status, amount_cents: 2349, reminder_days: 3 },
    ]),
  ])
})

it("续费提醒条能进入手工管理，支持没有候选时创建订阅", async () => {
  const reads = {
    goals: { items: [] },
    subscriptions: { today: "2024-01-31", items: [{
      name: "晨报", id: 2, amount_cents: 1200, frequency: "weekly", status: "active", remind: true, next_on: "2024-01-31",
    }] },
  }
  const writes = open("goals", reads, () => Response.json({ ok: true }))
  const notice = await screen.findByRole("link", { name: /续费提醒/ })
  expect(notice.getAttribute("href")).toBe("/tools/recurring?tab=subscriptions")
  fireEvent.click(notice)
  fireEvent.click(await screen.findByRole("button", { name: "添加订阅" }))
  fill("订阅名称", "晚报")
  fill("每期金额（元）", "2.01")
  click("保存")
  await waitFor(() => expect(writes).toEqual([
    ["subscriptions", "POST", { name: "晚报", amount_cents: 201, frequency: "monthly", anchor_on: todayISO(), status: "active", reminder_days: 3, client_key: expect.any(String) }],
  ]))
})

it("只汇总活跃订阅并按续费日期展示，跨闰日倒计时", async () => {
  const base = { status: "active", amount_cents: 100, frequency: "monthly", next_on: "2024-03-01" }
  const items = [
    { ...base, id: 1, name: "旧刊", status: "cancelled" },
    { ...base, id: 2, name: "月刊" },
    { ...base, id: 3, name: "暂停刊", status: "paused" },
    { ...base, id: 4, name: "周刊", frequency: "weekly", next_on: "2024-02-29" },
    { ...base, id: 5, name: "年刊", frequency: "yearly", next_on: "2024-04-01" },
  ]
  open("subscriptions", { subscriptions: { today: "2024-02-28", items } }, () => Response.json({}))
  expect((await screen.findByText("折合月均")).parentElement?.textContent).toContain("¥5.42")
  expect(screen.getByText("折合年付").parentElement?.textContent).toContain("¥65.00")
  const summaryBar = screen.getByRole("region", { name: "订阅支出概览" })
  expect(summaryBar.textContent).toContain("活跃订阅 3 项")
  expect(summaryBar.textContent).toContain("¥5.42")
  expect(summaryBar.textContent).toContain("本月待续费 1 笔")
  expect(screen.getByText("还有 2 天")).toBeTruthy()
  expect(screen.getAllByText(/^(周刊|月刊|年刊|暂停刊|旧刊)$/).map((el) => el.textContent))
    .toEqual(["周刊", "月刊", "年刊", "暂停刊", "旧刊"])
})
