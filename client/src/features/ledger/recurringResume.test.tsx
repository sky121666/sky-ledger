// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, client, defaults } from "@/core"
import { TemplatesModal } from "./TemplatesModal"

const rule = {
  id: 7, name: "房租", type: "expense", account_id: 1, amount_cents: 12345,
  frequency: "monthly", next_run_on: "2024-01-31", auto_enabled: false,
}
const preview = {
  ...rule, to_account_id: null, page: 1, page_size: 60, total: 2, next_run_on: "2024-03-31", preview_token: "snapshot",
  items: [
    { occurred_on: "2024-01-31", amount_cents: 12345, possible_duplicate: true },
    { occurred_on: "2024-02-29", amount_cents: 12345, possible_duplicate: false },
  ],
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function open(options: { enabled?: boolean; hidden?: boolean; conflict?: boolean; pageToken?: string } = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  let enabled = !!options.enabled
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/7/resume-preview")) {
      if (!options.pageToken) return Response.json(preview)
      const page = url.endsWith("page=2") ? 2 : 1
      return Response.json({ ...preview, page, page_size: 1, items: [preview.items[page - 1]],
        preview_token: page === 2 ? options.pageToken : preview.preview_token })
    }
    if (url.endsWith("/7/resume")) {
      if (options.conflict) return Response.json({ error: { message: "计划发生变化" } }, { status: 409 })
      enabled = true
      return Response.json({ executed: JSON.parse(String(init.body)).dates.length, next_run_on: preview.next_run_on })
    }
    if (init.method === "PUT") enabled = false
    return Response.json({ items: [{ ...rule, auto_enabled: enabled }] })
  })
  vi.stubGlobal("fetch", fetch)
  client.setQueryData(["recurring"], { items: [{ ...rule, auto_enabled: enabled }] })
  client.setQueryData(["accounts"], { items: [{ id: 1, name: "工资卡" }] })
  for (const key of ["tags", "categories?type=income", "categories?type=expense"]) client.setQueryData([key], { items: [] })
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: !!options.hidden }, user: 1, quick: vi.fn(), update: vi.fn() }}>
        <TemplatesModal mode="recurring" close={vi.fn()} />
      </AppContext.Provider>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole("switch", { name: "自动执行房租" }))
  return () => fetch.mock.calls.filter(([, init]) => init.method !== "GET")
    .map(([url, init]) => [url, init.method, JSON.parse(String(init.body))])
}

it("恢复前逐期核对风险和金额，默认不补记，取消不修改", async () => {
  const writes = open()
  const modal = within(await screen.findByRole("dialog", { name: /恢复/ }))
  await modal.findByText("2024-01-31")
  expect(modal.getByText("2024-02-29")).toBeTruthy()
  expect(modal.getByText(/2024-03-31/)).toBeTruthy()
  expect(modal.getAllByText(/¥123.45/)).toHaveLength(2)
  expect(modal.getByText(/同日已有/)).toBeTruthy()
  expect(modal.getAllByRole<HTMLInputElement>("checkbox").every((el) => !el.checked)).toBe(true)
  expect(modal.getByRole("button", { name: "从下期开始" })).toBeTruthy()
  fireEvent.click(modal.getByRole("button", { name: "取消" }))
  expect(writes()).toEqual([])
})

it.each([true, false])("只提交明确勾选的日期，是否选择补记 %s", async (selected) => {
  const writes = open()
  const checkbox = await screen.findByRole("checkbox", { name: /2024-02-29/ })
  if (selected) fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole("button", { name: selected ? /补记 1 笔并恢复/ : "从下期开始" }))
  await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true"))
  expect(writes()).toEqual([[expect.stringMatching(/recurring\/7\/resume$/), "POST", {
    preview_token: "snapshot", dates: selected ? ["2024-02-29"] : [],
  }]])
})

it("确认冲突后留在恢复页，隐藏金额并允许重新核对", async () => {
  const writes = open({ hidden: true, conflict: true })
  fireEvent.click(await screen.findByRole("checkbox", { name: /2024-01-31/ }))
  expect(document.body.textContent).not.toContain("123.45")
  fireEvent.click(screen.getByRole("button", { name: /补记 1 笔并恢复/ }))
  expect((await screen.findByRole("alert")).textContent).toContain("计划发生变化")
  expect(screen.getByRole("button", { name: "重新核对" })).toBeTruthy()
  expect(writes()).toHaveLength(1)
})

it("暂停仅传开关，避免回写缓存的金额和计划日期", async () => {
  const writes = open({ enabled: true })
  await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false"))
  expect(writes()).toEqual([[expect.stringMatching(/recurring\/7$/), "PUT", { auto_enabled: false }]])
})

it.each(["snapshot", "updated"])("翻页后仅同一版本保留选择 %s", async (pageToken) => {
  const writes = open({ pageToken })
  fireEvent.click(await screen.findByRole("checkbox", { name: /2024-01-31/ }))
  fireEvent.click(screen.getByRole("button", { name: "下一页" }))
  fireEvent.click(await screen.findByRole("checkbox", { name: /2024-02-29/ }))
  const dates = pageToken === "snapshot" ? ["2024-01-31", "2024-02-29"] : ["2024-02-29"]
  fireEvent.click(screen.getByRole("button", { name: `补记 ${dates.length} 笔并恢复` }))
  await screen.findByRole("switch")
  expect(writes()[0][2]).toEqual({ preview_token: pageToken, dates })
})
