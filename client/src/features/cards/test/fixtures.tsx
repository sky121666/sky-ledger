import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { toast } from "sonner"
import { afterEach, vi } from "vitest"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { resetMemoryOfflineStore } from "@/platform/offlineStore"
import { clearSyncMemory } from "@/platform/syncQueue"
import { tools } from "@/tools/catalog"
import { ToolContent } from "@/tools/ToolContent"
import type { Statement } from "../api"

const statement: Statement = {
  account_id: 3, as_of: "2024-03-10", statement_start: "2024-02-01", statement_on: "2024-02-29",
  next_statement_on: "2024-03-31", due_on: "2024-03-10", days_until_due: 0,
  settings: { version: 1, statement_day: 31, due_day: 10, minimum_bps: 1000, minimum_floor_cents: 0,
    opening_cents: 1000, manual_minimum_cents: null },
  carry_cents: 1000, billed_cents: 8500, paid_cents: 200, offset_cents: 300, remaining_cents: 8000,
  unbilled_cents: 1200, debt_cents: 9200, available_cents: 10800, minimum_cents: 850, minimum_remaining_cents: 350,
  items: [
    { transaction_id: 5, refund_of_id: 1, occurred_on: "2024-03-04", kind: "refund", remark: "退运费", delta_cents: -300, applied_cents: 300 },
    { transaction_id: 4, refund_of_id: null, occurred_on: "2024-03-03", kind: "payment", remark: "", delta_cents: -200, applied_cents: 200 },
    { transaction_id: 2, refund_of_id: null, occurred_on: "2024-03-01", kind: "expense", remark: "咖啡", delta_cents: 1200, applied_cents: 0 },
    { transaction_id: 1, refund_of_id: null, occurred_on: "2024-02-29", kind: "expense", remark: "车票", delta_cents: 7500, applied_cents: 0 },
  ],
}

function mount({ search = "?account=3", hidden = false, fail = false, noCards = false, unsafe = false } = {}) {
  let bill = structuredClone(statement)
  if (unsafe) bill.settings.minimum_floor_cents = Number.MAX_SAFE_INTEGER + 1
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.slice("/api/v1/".length)
    if (path === "accounts") return Response.json({ items: [
      { id: 1, name: "储蓄卡", type: "bank" }, { id: 4, name: "房贷", type: "loan" },
      { id: 5, name: "旧卡", type: "credit", is_archived: true },
      ...(noCards ? [] : [
        { id: 2, name: "家庭卡", type: "credit", balance_cents: 9200, credit_limit_cents: 20000 },
        { id: 3, name: "交通卡", type: "credit", balance_cents: bill.debt_cents, credit_limit_cents: 20000 },
      ]),
    ] })
    if (path === "transactions" && init.method === "POST") {
      const body = JSON.parse(String(init.body))
      bill = { ...bill, paid_cents: 8200, remaining_cents: 0, debt_cents: 1200, minimum_remaining_cents: 0 }
      return Response.json({ id: 6, ...body, account_name: "储蓄卡", to_account_name: "交通卡" })
    }
    if (path.startsWith("liabilities/cards/")) {
      if (init.method === "PUT") {
        if (fail) return Response.json({ error: { message: "设置冲突，请刷新" } }, { status: 409 })
        const settings = JSON.parse(String(init.body))
        bill = { ...bill, settings: { ...settings, version: 2 }, minimum_cents: settings.manual_minimum_cents }
      }
      if (path.endsWith("?as_of=2024-02-28")) return Response.json({
        ...bill, as_of: "2024-02-28", statement_on: "2024-01-31", statement_start: "2024-01-01", items: [],
      })
      return Response.json({ ...bill, account_id: Number(path.split("/").at(-1)) })
    }
    return Response.json({ items: [] })
  })
  vi.stubGlobal("fetch", fetch)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  setActiveSyncUser(1)
  render(
    <MemoryRouter initialEntries={["/tools/cards" + search]}>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
          <ConfirmProvider><TipProvider>
            <ToolContent entry={tools.find(({ key }) => key === "cards")!} />
          </TipProvider></ConfirmProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return {
    reads: () => fetch.mock.calls.filter(([, init]) => init.method === "GET").map(([url]) => url),
    writes: () => fetch.mock.calls.filter(([, init]) => init.method !== "GET")
      .map(([url, init]) => ({ url, method: init.method, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) })),
  }
}

afterEach(() => {
  cleanup()
  toast.dismiss()
  client.clear()
  clearSyncMemory()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.getByRole("button", { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

export { button, click, fill, mount }
