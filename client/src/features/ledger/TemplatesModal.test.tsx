// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { client } from "@/core"
import { TemplatesModal } from "./TemplatesModal"

const legacy = { id: 1, name: "家庭视频会员连续包月", type: "expense", frequency: "monthly", amount_cents: 2500, account_id: 1 }

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

function show(fields: { auto_enabled?: boolean; next_run_on?: string }) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  for (const key of ["accounts", "tags", "categories?type=income", "categories?type=expense"]) {
    client.setQueryData([key], { items: [] })
  }
  client.setQueryData(["recurring"], { items: [{ ...legacy, ...fields }] })
  const scheduled = { ...legacy, auto_enabled: true, next_run_on: "2027-01-22" }
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json(init.method === "PUT" ? scheduled : { items: [scheduled] }))
  vi.stubGlobal("fetch", fetch)
  render(<QueryClientProvider client={client}><TemplatesModal mode="recurring" close={vi.fn()} /></QueryClientProvider>)
  return fetch
}

it.each([{}, { auto_enabled: true, next_run_on: " " }])("无执行日的旧规则不显示自动运行，开启时仅由服务器生成下期 %j", async fields => {
  const fetch = show(fields)
  const toggle = screen.getByRole("switch", { name: "自动执行" + legacy.name })
  expect(toggle.getAttribute("aria-checked")).toBe("false")
  expect(screen.getByText(/未设置执行日/)).toBeTruthy()
  expect(screen.queryByText(/自动已暂停/)).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))
  expect(await screen.findByText(/下次自动 2027-01-22/)).toBeTruthy()
  expect(fetch.mock.calls.filter(([, init]) => init.method !== "GET")
    .map(([url, init]) => [url, init.method, JSON.parse(String(init.body))]))
    .toEqual([[expect.stringMatching(/recurring\/1$/), "PUT", { auto_enabled: true }]])
  expect(fetch.mock.calls.some(([url]) => url.includes("resume-preview"))).toBe(false)
})

it("有计划日而未存开关时按默认启用，规则名与完整日期没有截断容器", () => {
  show({ next_run_on: "2027-01-22" })
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true")
  expect(screen.getByText(legacy.name).closest(".truncate")).toBeNull()
  expect(screen.getByText(/下次自动 2027-01-22/).closest(".truncate")).toBeNull()
})

it("模板与周期列表统一支出红色 −¥、收入绿色 +¥、转账与零值中性色", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  for (const key of ["accounts", "tags", "categories?type=income", "categories?type=expense"]) {
    client.setQueryData([key], { items: [] })
  }
  client.setQueryData(["templates"], {
    items: [
      { id: 1, name: "午餐", type: "expense", amount_cents: 2500, account_id: 1 },
      { id: 2, name: "发薪", type: "income", amount_cents: 800000, account_id: 1 },
      { id: 3, name: "转存", type: "transfer", amount_cents: 50000, account_id: 1, to_account_id: 2 },
      { id: 4, name: "零元", type: "expense", amount_cents: 0, account_id: 1 },
    ],
  })
  render(<QueryClientProvider client={client}><TemplatesModal mode="templates" close={vi.fn()} /></QueryClientProvider>)
  expect(screen.getByText("−¥25.00").className).toContain("text-[var(--danger)]")
  expect(screen.getByText("+¥8,000.00").className).toContain("text-[var(--income)]")
  expect(screen.getByText("¥500.00").className).toContain("text-[var(--ink)]")
  expect(screen.getByText("¥0.00").className).toContain("text-[var(--ink)]")
})
