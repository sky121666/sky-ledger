import { afterEach, beforeEach, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { useState } from "react"
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import type { Transaction } from "@/types/api"
import { ToolPage } from "@/tools/ToolPage"

vi.mock("@/tools/modules", () => ({
  modules: Object.fromEntries([
    "history", "bank", "cards", "splits", "sharing", "assets", "remote", "files", "plans", "rules", "yearly",
  ].map((key) => [`../features/${key}/${key === "rules" ? "tool" : "index"}.ts`, vi.fn(async () => ({
    Tool: () => <><h1>已打开 {key}</h1>{key === "cards" && <SwitchCard />}</>,
    SubscriptionNotice: () => <span>订阅提醒</span>,
  }))])),
}))

function SwitchCard() {
  const [, setParams] = useSearchParams()
  const [changed, setChanged] = useState(false)
  return <button onClick={() => { setParams({ account: "7" }, { replace: true }); setChanged(true) }}>{changed ? "已切换" : "切换账户"}</button>
}

const transaction: Transaction = {
  id: 8, type: "expense", remark: "午餐", amount_cents: 2145, account_id: 5, account_name: "储蓄卡",
  occurred_on: "2026-10-01", category_name: "餐饮", tags: [], updated_at: "2026-10-01T10:00:00Z",
  to_account_id: null, to_account_name: "", category_id: 7, category_icon: "tag", created_at: "2026-10-01T10:00:00Z",
}

function Path() {
  const location = useLocation()
  return <output data-testid="path">{location.pathname}{location.search}</output>
}

function mount(path = "/tools", child?: React.ReactNode, rail = false) {
  const quick = vi.fn()
  const prefs = { ...defaults, nav_mode: rail ? "rail" as const : "top" as const }
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ user: 2, prefs, quick, update: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <ConfirmProvider><TipProvider>
            <Routes>
              <Route path="/tools/*" element={<ToolPage />} />
              <Route path="*" element={child ?? <div>原页面</div>} />
            </Routes>
            <Path />
          </TipProvider></ConfirmProvider>
        </MemoryRouter>
      </AppContext.Provider>
    </QueryClientProvider>,
    { onCaughtError: () => {} },
  )
  return quick
}

function viewport(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)" ? width < 768 : query === "(min-width: 960px)" && width >= 960,
    addEventListener() {}, removeEventListener() {},
  }))
}

beforeEach(() => {
  viewport(1200)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

export { mount, transaction, viewport }
