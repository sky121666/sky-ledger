// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { ConfirmProvider } from "@/components/ui"
import { AppContext, client, defaults } from "@/core"
import { Tool } from "."
import { allocate } from "./draft"

const provider = { id: 4, name: "测试服务", base_url: "https://mock.invalid/v1", model: "test", is_default: true, allow_data_upload: true }
const scan = {
  merchant: "测试商店", occurred_on: "2026-03-13", amount_cents: 899, discount_cents: 100, image_sha256: "a".repeat(64),
  items: [
    { name: "苹果", unit: "斤", quantity: 1.25, amount_cents: 500, category_name: "餐饮" },
    { name: "肥皂", unit: "块", quantity: 2, amount_cents: 500, category_name: "日用" },
  ],
}
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
})

function setup({ hidden = false, allowed = true, retry = false, unreadable = false } = {}) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true })
  const writes: { path: string; body: Record<string, unknown>; key: string | null }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.split("/api/v1/")[1]
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body))
      writes.push({ path, body, key: new Headers(init.headers).get("Idempotency-Key") })
      if (path === "ai/shopping") return unreadable ? Response.json({ error: { message: "无法识别" } }, { status: 400 }) : Response.json(scan)
      if (path === "inventory/shopping") {
        if (retry && writes.filter((v) => v.path === path).length === 1) {
          return Response.json({ error: { message: "网络中断" } }, { status: 503 })
        }
        return Response.json({ transaction_id: 7, stock_count: body.items.filter((v: { stock: boolean }) => v.stock).length, replayed: retry })
      }
    }
    const items: Record<string, unknown[]> = {
      accounts: [{ id: 1, name: "已归档", is_archived: true }, { id: 2, name: "钱包", is_archived: false }],
      "categories?type=expense": [{ id: 3, name: "餐饮" }, { id: 9, name: "日用" }],
      "inventory?tab=all&q=": [{ id: 42, name: "香皂", unit: "包" }],
      "ai/providers": [{ ...provider, allow_data_upload: allowed }],
      "inventory/shopping?page=1": [],
    }
    return Response.json({ items: items[path], total: 0 })
  })
  vi.stubGlobal("fetch", fetch)
  render(<MemoryRouter><QueryClientProvider client={client}>
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: hidden }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <ConfirmProvider><Tool /></ConfirmProvider>
    </AppContext.Provider>
  </QueryClientProvider></MemoryRouter>)
  return { writes, fetch }
}

async function photo() {
  const file = new File(["test"], "虚构小票.png", { type: "image/png" })
  fireEvent.change(await screen.findByLabelText("小票图片"), { target: { files: [file] } })
  await screen.findByAltText("本地小票预览")
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
async function select(label: string, name: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name }))
}
async function submit() {
  click(/保存一笔支出/)
  fireEvent.click(await screen.findByRole("button", { name: "确认记账" }))
}

it("图片明确授权后才出站，编辑差额和商品，单笔提交选择的库存，重试复用编号", async () => {
  const { writes, fetch } = setup({ retry: true })
  expect((await screen.findByLabelText("拍摄小票")).getAttribute("capture")).toBe("environment")
  await photo()
  click("识别商品")
  expect(await screen.findByText(/mock.invalid/)).toBeTruthy()
  click("取消")
  expect(writes).toHaveLength(0)
  click("识别商品")
  click("确认发送")
  expect(await screen.findByText("实付少 ¥0.01")).toBeTruthy()
  expect(writes[0].body).toEqual({ confirmed: true, provider_id: 4, model: "test", base_url: provider.base_url, image_base64: "dGVzdA==", mime_type: "image/png" })
  expect((screen.getByRole("button", { name: /保存一笔支出/ }) as HTMLButtonElement).disabled).toBe(true)
  change("整单优惠（元）", "1.01")
  change("商品名 1", "红苹果")
  expect(screen.getByText("金额一致")).toBeTruthy()
  expect(screen.getByText("¥4.49")).toBeTruthy()
  fireEvent.click(screen.getByRole("switch", { name: "商品 2 入库" }))
  await select("入库物品 2", /香皂/)
  change("数量 2", "3")
  await submit()
  await screen.findByText(/网络中断/)
  expect(writes[1].key).toBeTruthy()
  expect(writes[1].body).toEqual({
    account_id: 2, merchant: "测试商店", occurred_on: "2026-03-13", amount_cents: 899, discount_cents: 101, image_sha256: scan.image_sha256,
    items: [
      { name: "红苹果", quantity: 1.25, unit: "斤", category_id: 3, amount_cents: 500, stock: false, item_id: 0, expires_on: "" },
      { name: "肥皂", quantity: 3, unit: "包", category_id: 9, amount_cents: 500, stock: true, item_id: 42, expires_on: "" },
    ],
  })
  await submit()
  await screen.findByText(/未重复记账或入库/)
  expect(writes[2]).toEqual(writes[1])
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith("/accounts")).length).toBeGreaterThan(1))
  expect(screen.queryByAltText("本地小票预览")).toBeNull()
})

it("禁传时可手工录入，选择分类，增删行并仅记账", async () => {
  const { writes } = setup({ allowed: false })
  await photo()
  expect((screen.getByRole("button", { name: "识别商品" }) as HTMLButtonElement).disabled).toBe(true)
  change("商品名 1", "鲜奶")
  change("行金额 1", "12.35")
  await select("支出分类 1", "餐饮")
  click("添加商品")
  click("删除商品 2")
  click("填入应付")
  await submit()
  await screen.findByText(/已记 1 笔支出，入库 0 项/)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ path: "inventory/shopping", body: { image_sha256: "", amount_cents: 1235 } })
})

it("隐藏金额时需先显式查看，识别失败保留手填内容", async () => {
  const { writes } = setup({ hidden: true, unreadable: true })
  expect(screen.queryByLabelText("行金额 1")).toBeNull()
  click("查看金额")
  await photo()
  change("商品名 1", "手填条目")
  click("识别商品")
  click("确认发送")
  await screen.findByText(/已保留原内容/)
  expect(screen.getByDisplayValue("手填条目")).toBeTruthy()
  expect(writes).toHaveLength(1)
})

it("超出浮点乘法精度的金额按整数余数分摊，零额分类不计", () => {
  const row = (category_id: number, amount_cents: number) => ({
    category_id, amount_cents, quantity: 1, name: "", stock: false, unit: "", item_id: 0, expires_on: "",
  })
  const gross = Number.MAX_SAFE_INTEGER
  const parts = allocate([row(1, gross - 3), row(2, 3), row(3, 0)], gross, gross - 1)
  expect(parts.map((v) => v.amount)).toEqual([gross - 4, 3])
})

it("空白单行草稿隐藏清空草稿与删除按钮，删除多行商品支持 5 秒撤销恢复", async () => {
  const { notify } = await import("@/core").then((m) => ({ notify: vi.spyOn(m, "notify").mockImplementation(() => {}) }))
  setup({ allowed: false })
  await screen.findByLabelText("商品名 1")
  expect(screen.queryByRole("button", { name: "清空草稿" })).toBeNull()
  expect(screen.queryByRole("button", { name: "删除商品 1" })).toBeNull()
  expect(screen.queryByRole("button", { name: "拍照" })).toBeNull()
  change("商品名 1", "鲜奶")
  expect(screen.getByRole("button", { name: "清空草稿" })).toBeTruthy()
  click("添加商品")
  change("商品名 2", "鸡蛋")
  click("删除商品 2")
  expect(screen.queryByDisplayValue("鸡蛋")).toBeNull()
  expect(notify).toHaveBeenCalledWith("已移除「鸡蛋」", expect.objectContaining({
    duration: 5000,
    action: expect.objectContaining({ label: "撤销" }),
  }))
  const undo = notify.mock.calls[0]?.[1]?.action?.onClick
  expect(undo).toBeTypeOf("function")
  const { act } = await import("@testing-library/react")
  act(() => { undo?.() })
  expect(screen.getByDisplayValue("鸡蛋")).toBeTruthy()
})
