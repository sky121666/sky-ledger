// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults, todayISO } from "@/core"
import { GoalsTool, RolloverTool, SubscriptionsTool } from "./index"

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
              <Route path="/tools/rollover" element={<RolloverTool />} />
              <Route path="/tools/subscriptions" element={<SubscriptionsTool />} />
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
  ["rollover?month=2024-02", "预算结转"],
  ["subscriptions", "订阅管理"],
])("独立入口 %s 显示%s", (path, name) => {
  open(path, {}, () => Response.json({}))
  expect(screen.getByRole("heading", { name, level: 1 })).toBeTruthy()
})

const preview = {
  month: "2024-02", next_month: "2024-03", preview_token: "snapshot",
  items: [
    { budget_id: 3, name: "月度总预算", limit_cents: 50600, spent_cents: 20000, amount_cents: 30600, applied_cents: 0, before_cents: 10000, after_cents: 40600 },
    { budget_id: 5, name: "交通", limit_cents: 800, spent_cents: 800, amount_cents: 0, applied_cents: 0, before_cents: 0, after_cents: 0 },
  ],
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

it("默认不勾选，金额切换遵从隐私设置，取消和预览均不写入，冲突后必须重新核对", async () => {
  const reads = { "rollover?month=2024-02": preview }
  const writes = open("rollover?month=2024-02", reads, () => {
    reads["rollover?month=2024-02"] = { ...preview, preview_token: "fresh" }
    return Response.json({ error: { message: "预算已变化" } }, { status: 409 })
  }, true)
  const checkbox = await screen.findByRole<HTMLInputElement>("checkbox", { name: "结转月度总预算" })
  expect(document.body.textContent).not.toContain("306.00")
  expect(checkbox.checked).toBe(false)
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "结转交通" }).disabled).toBe(true)
  fireEvent.click(checkbox)
  click(/结转所选/)
  click("取消")
  expect(writes).toEqual([])
  click(/结转所选/)
  click("确认结转")
  await screen.findByText("预算已变化")
  expect(writes).toEqual([["rollover", "POST", { month: "2024-02", budget_ids: [3], confirm: true, preview_token: "snapshot" }]])
  click("重新预览")
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "结转月度总预算" }).checked).toBe(false))
})

it("确认成功后刷新，已结转项目不能再选择", async () => {
  const reads = { "rollover?month=2024-02": preview }
  const writes = open("rollover?month=2024-02", reads, () => {
    reads["rollover?month=2024-02"] = {
      ...preview, preview_token: "done", items: [{ ...preview.items[0], amount_cents: 0, applied_cents: 30600 }],
    }
    return Response.json({ applied: 1 })
  })
  fireEvent.click(await screen.findByRole("checkbox", { name: "结转月度总预算" }))
  expect(screen.getByText("¥406.00")).toBeTruthy()
  click(/结转所选/)
  click("确认结转")
  await screen.findByText(/已结转/)
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "结转月度总预算" }).disabled).toBe(true)
  expect(writes.length).toBe(1)
})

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

it("预算提醒条能进入手工管理，支持没有候选时创建订阅", async () => {
  const reads = {
    "rollover?month=2024-02": preview,
    subscriptions: { today: "2024-01-31", items: [{
      name: "晨报", id: 2, amount_cents: 1200, frequency: "weekly", status: "active", remind: true, next_on: "2024-01-31",
    }] },
  }
  const writes = open("rollover?month=2024-02", reads, () => Response.json({ ok: true }))
  const notice = await screen.findByRole("link", { name: /续费提醒/ })
  expect(notice.getAttribute("href")).toBe("/tools/subscriptions")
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
  expect(screen.getByText("还有 2 天")).toBeTruthy()
  expect(screen.getAllByText(/^(周刊|月刊|年刊|暂停刊|旧刊)$/).map((el) => el.textContent))
    .toEqual(["周刊", "月刊", "年刊", "暂停刊", "旧刊"])
})
