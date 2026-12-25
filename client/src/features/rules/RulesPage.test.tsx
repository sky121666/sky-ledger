// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, client, defaults } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { setActiveSyncUser } from "@/platform/bridge"
import { Tool } from "./tool"
import type { Rule } from "./api"

const rule: Rule = { id: 2, field: "merchant", mode: "contains", pattern: "星辰", type: "expense", enabled: true, priority: 100,
  category_id: 3, category_name: "饮品", updated_at: "2026-12-01T10:00:00Z" }
const match = { id: 9, account_name: "现金", amount_cents: 1590, remark: "星辰咖啡", type: "expense", occurred_on: "2026-11-03",
  pattern: "星辰", rule_id: 2, category_id: 3, category_name: "饮品", updated_at: "2026-11-03T11:00:00Z", preview_token: "f".repeat(64) }
const categories = [{ id: 3, name: "饮品", type: "expense" }, { id: 4, name: "工资", type: "income" }]

function setup(list: Rule[] = [rule], path = "/tools/rules", fail = false) {
  let matches = [match, { ...match, id: 7, remark: "星辰茶屋", preview_token: "a".repeat(64) }]
  const writes: { url: string; method: string; body: Record<string, unknown> }[] = []
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const method = init.method!
    if (method === "GET") {
      if (url === "/api/v1/categories") return Response.json({ items: categories })
      if (url === "/api/v1/rules") return Response.json({ items: list })
      if (url.startsWith("/api/v1/rules/preview")) return Response.json({ items: matches, next_before_id: 0 })
      throw new Error(url)
    }
    const body = JSON.parse(String(init.body))
    writes.push({ url, method, body })
    if (url === "/api/v1/rules/apply") {
      if (fail) return Response.json({ error: { message: "预览已失效" } }, { status: 409 })
      matches = matches.filter((row) => row.id !== body.items[0].id)
      return Response.json({ updated: 1 })
    }
    if (method === "DELETE") list = []
    else list = [{ ...rule, ...body, updated_at: method === "PUT" ? "2026-12-01T10:01:00Z" : rule.updated_at }]
    return Response.json(list[0] ?? { ok: true })
  })
  vi.stubGlobal("fetch", fetcher)
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: true }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <ConfirmProvider><Tool /></ConfirmProvider>
    </AppContext.Provider>
  </QueryClientProvider></MemoryRouter>)
  return { writes, fetcher }
}

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.unstubAllGlobals()
})

it("手机关键词输入后抽屉高度随可见视口恢复，保存留在滚动区外并只提交一次", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {} }))
  const viewport = Object.assign(new EventTarget(), { height: 874, offsetTop: 0 })
  vi.stubGlobal("innerHeight", 874)
  vi.stubGlobal("visualViewport", viewport)
  const { writes } = setup([])
  const create = screen.getByRole("button", { name: "新建规则" })
  await waitFor(() => expect(create.hasAttribute("disabled")).toBe(false))
  fireEvent.click(create)
  const dialog = await screen.findByRole("dialog")
  const keyword = within(dialog).getByLabelText<HTMLInputElement>("关键词")
  const save = within(dialog).getByRole<HTMLButtonElement>("button", { name: "保存规则" })
  keyword.scrollIntoView = vi.fn()
  act(() => {
    keyword.focus()
    viewport.height = 420
    viewport.offsetTop = 18
    viewport.dispatchEvent(new Event("resize"))
  })
  await waitFor(() => expect(dialog.style.bottom).toBe("436px"))
  expect(dialog.style.maxHeight).toContain("420px")
  fireEvent.change(keyword, { target: { value: "Bistro" } })
  act(() => {
    keyword.blur()
    viewport.height = 874
    viewport.offsetTop = 0
    viewport.dispatchEvent(new Event("resize"))
  })
  await waitFor(() => expect(dialog.style.bottom).toBe(""))
  expect(dialog.style.height).toBe("")
  expect(save.closest(".overflow-y-auto")).toBeNull()
  expect(save.form).toBe(keyword.form)
  fireEvent.click(save)
  await screen.findByRole("switch", { name: "启用规则 Bistro" })
  expect(writes).toMatchObject([{ method: "POST", body: { pattern: "Bistro", category_id: 3 } }])
})

it("新建时分类随收支联动，停用和删除携带当前版本", async () => {
  const { writes } = setup([])
  await screen.findByText("还没有规则")
  const newRule = screen.getByRole("button", { name: "新建规则" })
  await waitFor(() => expect(newRule.hasAttribute("disabled")).toBe(false))
  fireEvent.click(newRule)
  const editor = within(await screen.findByRole("dialog"))
  const advanced = editor.getByRole("button", { name: "高级匹配条件" })
  expect(advanced.getAttribute("aria-expanded")).toBe("false")
  expect(editor.getByRole("button", { name: "精确匹配" }).closest(".collapse-grid")).toBeNull()
  fireEvent.click(editor.getByRole("button", { name: "收入" }))
  fireEvent.click(editor.getByRole("button", { name: "描述" }))
  fireEvent.click(editor.getByRole("button", { name: "精确匹配" }))
  fireEvent.change(editor.getByLabelText("关键词"), { target: { value: "  月薪  " } })
  fireEvent.change(editor.getByLabelText("优先级"), { target: { value: "0" } })
  expect(advanced.getAttribute("aria-expanded")).toBe("true")
  expect(editor.getByText("保存规则").hasAttribute("disabled")).toBe(true)
  fireEvent.change(editor.getByLabelText("优先级"), { target: { value: "42" } })
  fireEvent.click(editor.getByText("保存规则"))
  const toggle = await screen.findByRole("switch", { name: "启用规则 月薪" })
  expect(writes[0]).toEqual({ url: "/api/v1/rules", method: "POST",
    body: { field: "description", mode: "exact", pattern: "月薪", type: "income", category_id: 4, priority: 42, enabled: true } })
  fireEvent.click(toggle)
  await screen.findByText(/已停用/)
  expect(writes[1]).toMatchObject({ method: "PUT", url: "/api/v1/rules/2", body: { enabled: false, base_updated_at: rule.updated_at } })
  fireEvent.click(screen.getByRole("button", { name: "删除规则 月薪" }))
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("删除规则"))
  await screen.findByText("还没有规则")
  expect(writes[2]).toEqual({ method: "DELETE", url: "/api/v1/rules/2", body: { base_updated_at: "2026-12-01T10:01:00Z" } })
})

it("只应用人工勾选并确认的交易，隐藏金额并刷新列表", async () => {
  const { writes } = setup()
  await screen.findByText("星辰")
  fireEvent.click(screen.getByText("预览匹配结果"))
  await screen.findByText("星辰咖啡")
  expect(document.body.textContent).not.toContain("15.90")
  fireEvent.click(screen.getByLabelText("选择交易 #9"))
  fireEvent.click(screen.getByText("应用所选（1）"))
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("取消"))
  expect(writes).toEqual([])
  fireEvent.click(screen.getByText("应用所选（1）"))
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("确认应用"))
  await waitFor(() => expect(screen.queryByText("星辰咖啡")).toBeNull())
  expect(screen.getByText("星辰茶屋")).toBeTruthy()
  expect(writes).toEqual([{ url: "/api/v1/rules/apply", method: "POST",
    body: { confirm: true, items: [{ id: 9, base_updated_at: match.updated_at, preview_token: match.preview_token }] } }])
})

it("指定交易仅预览，版本冲突清空选择且不会自动重试", async () => {
  const { fetcher, writes } = setup([rule], "/tools/rules?tx=9", true)
  await screen.findByText("星辰咖啡")
  expect(fetcher.mock.calls.some(([url]) => url.endsWith("/rules/preview?tx=9"))).toBe(true)
  expect(writes).toEqual([])
  fireEvent.click(screen.getByLabelText("选择交易 #9"))
  fireEvent.click(screen.getByText("应用所选（1）"))
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("确认应用"))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(screen.getByText("应用所选（0）").hasAttribute("disabled")).toBe(true)
  expect(writes).toHaveLength(1)
})

it.each([{ field: "description" as const }, { priority: 42 }, { enabled: false }])("编辑非默认条件时展开高级设置 %o", async (patch) => {
  setup([{ ...rule, ...patch }])
  const edit = await screen.findByRole("button", { name: "编辑规则 星辰" })
  await waitFor(() => expect(edit.hasAttribute("disabled")).toBe(false))
  fireEvent.click(edit)
  const advanced = await screen.findByRole("button", { name: "高级匹配条件" })
  expect(advanced.getAttribute("aria-expanded")).toBe("true")
  fireEvent.click(advanced)
  expect(advanced.getAttribute("aria-expanded")).toBe("false")
  expect(screen.getByLabelText("优先级")).toBeTruthy()
})

it("AI 分析归类展示新建分类建议并原子应用", async () => {
  let appliedBody: Record<string, unknown> | undefined
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/v1/categories") return Response.json({ items: categories })
    if (url === "/api/v1/rules") return Response.json({ items: [] })
    if (url === "/api/v1/ai/analyze-rules") return Response.json({
      source: "local", analyzed_transactions: 12, uncategorized_count: 3,
      proposals: [{
        pattern: "顺丰速运", field: "merchant", mode: "contains", type: "expense",
        category_id: 0, category_name: "快递物流",
        new_category: { name: "快递物流", icon: "package", type: "expense" },
        confidence: 0.85, reason: "匹配快递物流关键词",
        matched_uncategorized_count: 2, matched_total_count: 2, sample_remarks: ["顺丰速运"],
      }],
    })
    if (url === "/api/v1/rules/ai-apply") {
      appliedBody = JSON.parse(String(init.body))
      return Response.json({ created_categories: 1, created_rules: 1, classified_transactions: 2 })
    }
    return Response.json({ items: [] })
  }))
  render(<MemoryRouter initialEntries={["/tools/rules"]}><QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, ai_auto_create_category: true, ai_auto_create_rules: true }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <ConfirmProvider><Tool /></ConfirmProvider>
    </AppContext.Provider>
  </QueryClientProvider></MemoryRouter>)
  const trigger = await screen.findByRole("button", { name: "AI 分析归类" })
  await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false))
  fireEvent.click(trigger)
  expect(await screen.findByText(/\+ 新建「快递物流」/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "一键应用（1）" }))
  await waitFor(() => expect(appliedBody).toEqual({
    create_categories: true, create_rules: true, apply_to_uncategorized: true,
    items: [{ pattern: "顺丰速运", field: "merchant", mode: "contains", type: "expense", new_category: { name: "快递物流", icon: "package" }, priority: 100 }],
  }))
})
