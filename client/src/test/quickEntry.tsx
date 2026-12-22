import { useState } from "react"
import { afterEach, beforeEach, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { toast } from "sonner"
import { AppToaster } from "@/AppToaster"
import { AppContext, client, defaults } from "@/core"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import * as queue from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { resetMemoryOfflineStore } from "@/platform/offlineStore"
import { Quick } from "@/features/ledger"

const version = "2026-12-18T07:25:00Z"
const sample = { amount_cents: 1850, occurred_on: "2026-12-18", remark: "咖啡", tags: ["报销"], exclude_from_stats: true }
const transaction: Transaction = {
  ...sample, id: 42, type: "expense", account_id: 1, account_name: "储蓄卡", category_id: null, category_name: "",
  category_icon: "", to_account_id: null, to_account_name: "", updated_at: version, created_at: version,
}

const references = {
  accounts: [{ id: 1, name: "储蓄卡" }, { id: 2, name: "现金" }],
  "categories?type=expense": [{ id: 3, name: "餐饮" }, { id: 4, name: "交通" }],
  "categories?type=income": [{ id: 5, name: "奖金" }],
  tags: [{ id: 6, name: "报销" }],
  templates: [{ id: 7, name: "通勤", type: "expense", amount_cents: 250, account_id: 2, category_id: 4, tags: ["上班"] }],
}
let remove = vi.fn(async () => Response.json({ ok: true }))
const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  if (init.method === "DELETE") return remove()
  if (url.endsWith("/quick-entry")) return Response.json({ source: "local", draft: null, message: "请配置默认服务商" })
  if (url.endsWith("/delete-preview")) return Response.json({ transaction, refunds: [] })
  if (init.method === "POST" || init.method === "PUT") {
    const body = JSON.parse(String(init.body))
    return Response.json({ ...transaction, ...body, account_name: body.account_id === 1 ? "储蓄卡" : "现金",
      client_key: new Headers(init.headers).get("Idempotency-Key") })
  }
  return Response.json({ items: references[url.slice("/api/v1/".length) as keyof typeof references] ?? [] })
})

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", fetchMock)
  for (const [path, items] of Object.entries(references)) {
    if (path !== "templates") client.setQueryData([path], { items })
  }
})

afterEach(() => {
  cleanup()
  toast.dismiss()
  client.clear()
  queue.clearSyncMemory()
  resetMemoryOfflineStore()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
  remove = vi.fn(async () => Response.json({ ok: true }))
})

function mount(initial: Parameters<typeof Quick>[0]["initial"] = sample, hidden = false, initialAiOpen = false) {
  const close = vi.fn()
  const onSaved = vi.fn()
  const editTransaction = vi.fn()
  let openRow!: (tx: Transaction) => void
  function Entry() {
    const [open, setOpen] = useState(true)
    const [editing, setEditing] = useState<Transaction>()
    openRow = setEditing
    return (
      <AppContext.Provider value={{
        prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn(),
        editTransaction: (tx) => { editTransaction(tx); setEditing(tx) },
      }}>
        {open && <Quick initial={initial} initialAiOpen={initialAiOpen} close={() => { close(); setOpen(false) }} onSaved={onSaved} />}
        {editing && <Quick initial={editing} close={() => setEditing(undefined)} />}
      </AppContext.Provider>
    )
  }
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <TipProvider>
            <Entry />
            <AppToaster />
          </TipProvider>
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return { close, onSaved, editTransaction, openRow }
}

function button(name: string) { return screen.getByRole("button", { name }) }
function fill(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }
function writes() {
  return fetchMock.mock.calls.filter(([, init]) => init.method === "POST" || init.method === "PUT")
    .map(([url, init]) => ({ url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) }))
}

export { button, fetchMock, fill, mount, remove, sample, transaction, version, writes }
