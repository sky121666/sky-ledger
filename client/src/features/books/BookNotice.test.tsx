// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { AppContext, client, defaults } from "@/core"
import { BookNotice } from "./index"
import { putOutboxItem, resetMemoryOfflineStore, deleteOutboxItem, listOutbox } from "@/platform/offlineStore"
import { setActiveSyncUser } from "@/platform/bridge"
import { stubOfflineDatabase } from "@/test/offlineDatabase"

const { work, main } = vi.hoisted(() => {
  const main = { id: "main", name: "主账本", role: "owner", kind: "personal" }
  const work = { id: "c".repeat(32), name: "项目", kind: "work", role: "owner" }
  const nonce = "1-2-3-4"
  localStorage.setItem("sky_book_session_v1:", JSON.stringify({ id: 1, member: false, nonce }))
  sessionStorage.setItem("sky_book_tab_v1:", JSON.stringify({ nonce, book: work }))
  return { work, main }
})

beforeEach(() => {
  stubOfflineDatabase()
  setActiveSyncUser(1)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  client.clear()
  resetMemoryOfflineStore()
  vi.unstubAllGlobals()
})

function mount(view: React.ReactNode) {
  render(<QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: defaults, user: 1, quick: vi.fn(), update: vi.fn() }}>
      <MemoryRouter>{view}</MemoryRouter>
    </AppContext.Provider>
  </QueryClientProvider>)
}

const item = { action: "create", status: "pending", op_id: "one", created_at: "2026-01-01" } as const

it("只提示本服务器本用户其他账本待同步，不请求目录、不发送或删除任何队列", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const id = "e".repeat(32)
  for (const scope of ["web:1", "web:2", "https://two.invalid:1", "web:book:" + work.id + ":owner:1",
    "web:book:" + id + ":member:1", "web:book:" + id + ":owner:2"]) await putOutboxItem(scope, item)
  mount(<BookNotice quickOpen={false} />)
  const notice = await screen.findByRole("link", { name: /另有 1 本账本待同步/ })
  expect(notice.getAttribute("href")).toBe("/tools/books")
  expect(await listOutbox("web:1")).toHaveLength(1)
  await deleteOutboxItem("web:1", item.op_id)
  await client.invalidateQueries()
  await waitFor(() => expect(screen.queryByText(/另有.*待同步/)).toBeNull())
  expect(fetch).not.toHaveBeenCalled()
})

it.each([true, false])("有可用账户 %s 时正确显示子账本引导，并标明其他账本待同步", async hasAccount => {
  const { Tool } = await import("./tool")
  await putOutboxItem("web:1", item)
  const accounts = { items: hasAccount ? [{ id: 1, name: "现金" }] : [] }
  client.setQueryData(["accounts"], accounts)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("books")
    ? { items: [main, work], current_id: work.id } : accounts)))
  mount(<Tool />)
  await screen.findByRole("button", { name: "切换到主账本" })
  expect(Boolean(screen.queryByText(/添加账户，开始记账/))).toBe(!hasAccount)
  await screen.findByText(/待同步/)
})

it("按需加载的账本页能识别主界面的快记草稿并阻止切换", async () => {
  const { Tool } = await import("./tool")
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith("books")
    ? { items: [main, work], current_id: work.id } : { items: [] }))
  vi.stubGlobal("fetch", fetch)
  mount(<><BookNotice quickOpen /><Tool /></>)
  fireEvent.click(await screen.findByRole("button", { name: "切换到主账本" }))
  expect((await screen.findByRole("alert")).textContent).toContain("请先完成或关闭正在编辑的草稿")
  expect(fetch.mock.calls.filter(([url]) => url.endsWith("books"))).toHaveLength(1)
})
