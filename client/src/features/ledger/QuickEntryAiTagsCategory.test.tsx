// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { toast } from "sonner"
import { AppToaster } from "@/AppToaster"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { setActiveSyncUser } from "@/platform/bridge"
import type { Category, Transaction } from "@/types/api"
import { Quick } from "./QuickEntryModal"

const version = "2026-12-18T07:25:00Z"
const baseTx: Transaction = {
  id: 42, type: "expense", amount_cents: 2800, occurred_on: "2026-12-18", remark: "咖啡",
  tags: [], exclude_from_stats: false, account_id: 1, account_name: "储蓄卡",
  category_id: 3, category_name: "餐饮", category_icon: "utensils",
  to_account_id: null, to_account_name: "", updated_at: version, created_at: version,
}

let expenseCats: Category[] = []
let incomeCats: Category[] = []
let nextCatId = 99
let aiResponse: Record<string, unknown> = {}
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  expenseCats = [
    { id: 3, name: "餐饮", type: "expense", icon: "utensils", sort_order: 0, is_default: true },
    { id: 4, name: "交通", type: "expense", icon: "car", sort_order: 1, is_default: true },
  ]
  incomeCats = [
    { id: 5, name: "奖金", type: "income", icon: "gift", sort_order: 0, is_default: true },
  ]
  nextCatId = 99
  aiResponse = {}
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (url.endsWith("/ai/quick-entry") && method === "POST") return Response.json(aiResponse)
    if (url.endsWith("/categories") && method === "POST") {
      const body = JSON.parse(String(init?.body))
      const created: Category = {
        id: nextCatId++, name: body.name, type: body.type, icon: body.icon ?? "tag",
        sort_order: body.sort_order ?? 0, is_default: false,
      }
      if (created.type === "income") incomeCats = [...incomeCats, created]
      else expenseCats = [...expenseCats, created]
      return Response.json(created, { status: 201 })
    }
    if (url.endsWith("/categories?type=expense")) return Response.json({ items: expenseCats })
    if (url.endsWith("/categories?type=income")) return Response.json({ items: incomeCats })
    if (url.endsWith("/accounts")) return Response.json({ items: [{ id: 1, name: "储蓄卡" }, { id: 2, name: "现金" }] })
    if (url.endsWith("/tags")) return Response.json({ items: [{ id: 6, name: "报销" }] })
    if (url.endsWith("/transactions") && method === "POST") {
      const body = JSON.parse(String(init?.body))
      return Response.json({ ...baseTx, ...body, client_key: new Headers(init?.headers).get("Idempotency-Key") })
    }
    return Response.json({ items: [] })
  })
  vi.stubGlobal("fetch", fetchMock)
  client.setQueryData(["accounts"], { items: [{ id: 1, name: "储蓄卡" }, { id: 2, name: "现金" }] })
  client.setQueryData(["categories?type=expense"], { items: expenseCats })
  client.setQueryData(["categories?type=income"], { items: incomeCats })
  client.setQueryData(["tags"], { items: [{ id: 6, name: "报销" }] })
})

afterEach(() => {
  cleanup()
  toast.dismiss()
  client.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountQuick(opts: { initial?: Parameters<typeof Quick>[0]["initial"]; autoCreate?: boolean } = {}) {
  const close = vi.fn()
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <TipProvider>
            <AppContext.Provider value={{
              prefs: { ...defaults, ai_auto_create_category: Boolean(opts.autoCreate) },
              user: 1, update: vi.fn(), quick: vi.fn(),
            }}>
              <Quick initial={opts.initial ?? {}} initialAiOpen close={close} />
            </AppContext.Provider>
            <AppToaster />
          </TipProvider>
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return { close }
}

function postCalls(suffix: string) {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith(suffix) && init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init?.body)))
}

it("AI 识别返回的标签自动去重、去空白并合并到表单且随交易提交", async () => {
  aiResponse = {
    source: "ai",
    draft: {
      type: "expense", amount_cents: 6800, occurred_on: "2026-12-18", remark: "机场打车",
      suggested_account_id: 1, suggested_category_id: 4,
      suggested_tags: [" 报销 ", "出差", "  ", "出差", "团建 "],
    },
  }
  const { close } = mountQuick({ initial: { tags: ["报销"] } })
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "机场打车 68" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  expect(await screen.findByText("已回填")).toBeTruthy()
  for (const tag of ["#报销", "#出差", "#团建"]) {
    expect(screen.getByRole("button", { name: tag }).getAttribute("aria-pressed")).toBe("true")
  }
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(postCalls("/transactions")[0]).toMatchObject({
    amount_cents: 6800, category_id: 4, tags: ["报销", "出差", "团建"],
  })
})

it("开启 ai_auto_create_category 时自动新建未知分类并选中且提示", async () => {
  aiResponse = {
    source: "ai",
    draft: {
      type: "expense", amount_cents: 12000, occurred_on: "2026-12-18", remark: "猫粮",
      suggested_account_id: 1, suggested_category_id: null, suggested_category_name: "宠物",
      suggested_tags: ["喵星人"],
    },
  }
  const { close } = mountQuick({ autoCreate: true })
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "买猫粮 120" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  expect(await screen.findByText("已自动新建分类「宠物」")).toBeTruthy()
  expect(postCalls("/categories")).toEqual([{ name: "宠物", type: "expense", icon: "paw-print", color: "emerald", sort_order: 2 }])
  await waitFor(() => expect(screen.getByRole("button", { name: "宠物" }).getAttribute("aria-pressed")).toBe("true"))
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(postCalls("/transactions")[0]).toMatchObject({
    amount_cents: 12000, category_id: 99, tags: ["喵星人"],
  })
})

it("关闭 ai_auto_create_category 时显示一键新建分类入口，点击后创建并选中", async () => {
  aiResponse = {
    source: "ai",
    draft: {
      type: "income", amount_cents: 50000, occurred_on: "2026-12-18", remark: "技术专栏稿费",
      suggested_account_id: 1, suggested_category_id: 0, suggested_category_name: "稿费",
      suggested_tags: ["副业"],
    },
  }
  const { close } = mountQuick({ autoCreate: false })
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "收到稿费 500" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  const chip = await screen.findByRole("button", { name: "+ 新建「稿费」分类" })
  expect(postCalls("/categories")).toHaveLength(0)
  fireEvent.click(chip)
  expect(await screen.findByText("已新建分类「稿费」")).toBeTruthy()
  expect(postCalls("/categories")).toEqual([{ name: "稿费", type: "income", icon: "pencil", color: "purple", sort_order: 1 }])
  expect(screen.queryByRole("button", { name: "+ 新建「稿费」分类" })).toBeNull()
  await waitFor(() => expect(screen.getByRole("button", { name: "稿费" }).getAttribute("aria-pressed")).toBe("true"))
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(postCalls("/transactions")[0]).toMatchObject({
    type: "income", amount_cents: 50000, category_id: 99, tags: ["副业"],
  })
})
