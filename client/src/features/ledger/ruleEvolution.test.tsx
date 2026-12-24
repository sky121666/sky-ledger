// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { Inventory } from "@/features/inventory"
import { InstallmentsTool, LendingsTool, Liabilities } from "@/features/liabilities"
import * as session from "@/platform/bookSession"
import { setActiveSyncUser } from "@/platform/bridge"
import type { Transaction } from "@/types/api"
import { QuickEntrySaved } from "./QuickEntrySaved"
import { buildRuleCandidate } from "./ruleEvolution"

const args: Parameters<typeof buildRuleCandidate>[0] = {
  editing: { id: 1, category_id: 2 } as Transaction,
  categoryChosen: true, categoryId: 3, type: "expense", remark: "  Blue咖啡 · 拿铁",
  categories: [{ id: 3, name: "饮品", type: "expense", icon: "", is_default: false, sort_order: 0 }],
}
const candidate = { pattern: "Blue咖啡", type: "expense", categoryId: 3, categoryName: "饮品" } as const
const quick = vi.fn()
const writes: { url: string; method: string; body: Record<string, unknown> }[] = []

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET"
    if (method === "GET") return Response.json({ items: [] })
    writes.push({ url, method, body: JSON.parse(String(init.body ?? "{}")) })
    return Response.json({ id: 7, name: "已保存的药品" })
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  quick.mockClear()
  writes.length = 0
})

it("只向显式改分类的合法商户建议规则", () => {
  expect(buildRuleCandidate(args)).toEqual(candidate)
  const excluded: Partial<typeof args>[] = [
    { editing: undefined }, { editing: { ...args.editing!, refund_of_id: 8 } }, { type: "transfer" },
    { categoryChosen: false }, { categoryId: 2 }, { categoryId: null }, { categories: [] },
    ...["", "店", "咖".repeat(25), "123.00", "，。！"].map((remark) => ({ remark })),
  ]
  for (const patch of excluded) expect(buildRuleCandidate({ ...args, ...patch })).toBeUndefined()
  vi.spyOn(session, "isBookMember").mockReturnValue(true)
  expect(buildRuleCandidate(args)).toBeUndefined()
})

it.each([["contains", "UE咖"], ["exact", "blue咖啡"], ["starts_with", "BLU"]])(
  "跳过同类型已启用的 %s 匹配", (mode, pattern) => {
    const rule = { mode, pattern, type: "expense", enabled: true }
    client.setQueryData(["rules"], { items: [{ ...rule, enabled: false }, { ...rule, type: "income" }] })
    expect(buildRuleCandidate(args)).toEqual(candidate)
    client.setQueryData(["rules"], { items: [rule] })
    expect(buildRuleCandidate(args)).toBeUndefined()
  },
)

it("回执内确认后仅提交一次商户包含规则", async () => {
  const saved = { local: false, editId: 1, amountCents: 500, account: "现金", clientKey: "a", ruleCandidate: candidate }
  render(<QuickEntrySaved user={1} saved={saved} hidden={false} onDismiss={vi.fn()} />)
  const receipt = within(screen.getByRole("status"))
  expect(receipt.getByText("以后含「Blue咖啡」归饮品？")).toBeTruthy()
  expect(writes).toHaveLength(0)
  fireEvent.click(receipt.getByRole("button", { name: "存为规则" }))
  await waitFor(() => expect(receipt.queryByRole("button", { name: "存为规则" })).toBeNull())
  expect(writes).toEqual([{ url: "/api/v1/rules", method: "POST", body: {
    field: "merchant", mode: "contains", pattern: "Blue咖啡", type: "expense", category_id: 3, priority: 100, enabled: true,
  } }])
})

function LocationProbe() {
  return <output data-testid="route">{useNavigationType()}{useLocation().search}</output>
}

async function openIntent(path: string) {
  render(<MemoryRouter initialEntries={[path + "&note=测试备注&keep=yes"]}>
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ prefs: defaults, user: 1, update: vi.fn(), quick }}>
        <LocationProbe />
        <ConfirmProvider>
          <Routes>
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/liabilities" element={<Liabilities />} />
            <Route path="/tools/installments" element={<InstallmentsTool />} />
            <Route path="/tools/lendings" element={<LendingsTool />} />
          </Routes>
        </ConfirmProvider>
      </AppContext.Provider>
    </QueryClientProvider>
  </MemoryRouter>)
  const dialog = within(await screen.findByRole("dialog"))
  await waitFor(() => expect(screen.getByTestId("route").textContent).toBe("REPLACE?keep=yes"))
  const note = dialog.getByDisplayValue("测试备注")
  expect(note.closest("[inert]")).toBeTruthy()
  expect(dialog.getByRole("button", { name: /更多选填/ }).getAttribute("aria-expanded")).toBe("false")
  expect(dialog.queryByText("删除")).toBeNull()
  expect(writes).toHaveLength(0)
  return dialog
}

async function submit(path: string) {
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ method: "POST", url: "/api/v1/" + path })
  return writes[0].body
}

it.each([
  ["/inventory?intent=create&name=牙膏&category=日用品", "条码"],
  ["/liabilities?intent=lending&counterparty=小张&amount_cents=1025", "到期日"],
])("%s 展开与收起选填项时保留同一组字段", async (path, label) => {
  const dialog = await openIntent(path)
  const toggle = dialog.getByRole("button", { name: /更多选填/ })
  const field = dialog.getByText(label)
  const note = dialog.getByDisplayValue("测试备注")
  const panel = note.closest("[inert]")
  expect(field.closest("[inert]")).toBe(panel)
  if (label === "条码") {
    expect(dialog.getByDisplayValue("日用品").closest("[inert]")).toBe(panel)
    expect(dialog.queryByText("批次备注")).toBeNull()
  }
  fireEvent.click(toggle)
  expect(toggle.getAttribute("aria-expanded")).toBe("true")
  expect(field.closest("[inert]")).toBeNull()
  expect(note.closest("[inert]")).toBeNull()
  fireEvent.change(note, { target: { value: "修改备注" } })
  fireEvent.click(toggle)
  expect(dialog.getByDisplayValue("修改备注")).toBe(note)
  expect(note.closest("[inert]")).toBe(panel)
})

it.each(["/liabilities", "/tools/lendings"])("%s 借入预填只新建借贷记录", async (path) => {
  const dialog = await openIntent(path + "?intent=lending&direction=borrowed&counterparty=小张&amount_cents=1025")
  expect(dialog.getByDisplayValue("小张")).toBeTruthy()
  expect(dialog.getByDisplayValue("10.25")).toBeTruthy()
  expect(await submit("liabilities/lendings")).toMatchObject({ counterparty: "小张", direction: "borrowed", principal_cents: 1025, note: "测试备注" })
})

it("分期预填以分提交总额和每期金额", async () => {
  const dialog = await openIntent("/liabilities?intent=plan&name=电脑&total_cents=6000&periods=3&installment_cents=2000")
  for (const value of ["电脑", "60.00", "3", "20.00"]) expect(dialog.getByDisplayValue(value)).toBeTruthy()
  expect(await submit("liabilities/plans")).toMatchObject({ total_cents: 6000, installment_cents: 2000, total_periods: 3, note: "测试备注" })
})

it("无效分期数字留空", async () => {
  await openIntent("/liabilities?intent=plan&total_cents=1.5&periods=-1&installment_cents=9007199254740992")
  for (const key of ["amount", "periods", "installment"]) {
    expect(document.querySelector<HTMLInputElement>(`input[name="${key}"]`)?.value).toBe("")
  }
})

it.each([true, false])("药箱新建后按开关决定是否打开快捷记账 %s", async (sync) => {
  const dialog = await openIntent("/inventory?intent=create&name=药片&is_medicine=1&qty=2.5&category=常备药&expires_on=2027-01-02&expense_cents=1230")
  for (const value of ["药片", "盒", "2.5", "常备药"]) expect(dialog.getByDisplayValue(value)).toBeTruthy()
  const toggle = dialog.getByRole("switch", { name: /保存后同步记支出 ¥12.30/ })
  expect(toggle.getAttribute("aria-checked")).toBe("true")
  if (!sync) fireEvent.click(toggle)
  expect(quick).not.toHaveBeenCalled()
  expect(await submit("inventory/items")).toMatchObject({
    name: "药片", unit: "盒", category: "常备药", is_medicine: true, note: "测试备注",
    initial_batch: { quantity: 2.5, expires_on: "2027-01-02" },
  })
  expect(quick).toHaveBeenCalledTimes(sync ? 1 : 0)
  if (sync) expect(quick).toHaveBeenCalledWith("已保存的药品 12.30")
})
