// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { Car, Tag, Utensils } from "lucide-react"
import {
  cents,
  decimal,
  evalMoneyCents,
  hasArithmeticOp,
  AppContext,
  defaults,
  client,
  todayISO,
} from "./core"
import { resolveIcon, MoneyText, BrandMark } from "./components/bento"
import { ConfirmProvider } from "./components/ui"
import { record, flush } from "./platform/bridge"
import { Quick } from "./features/ledger"

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it.each([
  ["0.01", 1],
  ["0.29", 29],
  ["1234.56", 123456],
  ["-0.09", -9],
  ["90071992547409.91", Number.MAX_SAFE_INTEGER],
] as const)("精确到分 %s", (input, n) => {
  expect(cents(input)).toBe(n)
  expect(decimal(n)).toBe(input)
})

it.each(["1.111", "1e2", "90071992547409.92", "", "-"])("拒绝无效金额 %s", (input) =>
  expect(() => cents(input)).toThrow(),
)

it("支持安全整数分算式求值", () => {
  expect(hasArithmeticOp("12.5+28")).toBe(true)
  expect(hasArithmeticOp("12.5")).toBe(false)
  expect(evalMoneyCents("12.5+28")).toBe(4050)
  expect(evalMoneyCents("100-36.8")).toBe(6320)
  expect(evalMoneyCents("12 ＋ 3.45 － 0.45")).toBe(1500)
  expect(() => evalMoneyCents("12*3")).toThrow()
})

it("图标兼容旧分类与未知回退", () => {
  expect(resolveIcon("🚗")).toBe(Car)
  expect(resolveIcon("🍽️")).toBe(Utensils)
  expect(resolveIcon("unknown")).toBe(Tag)
})

it("品牌默认 sky账本、三态切换与全局金额遮罩", () => {
  const { container, rerender } = render(
    <>
      <BrandMark />
      <MoneyText value={123456} />
    </>,
  )
  expect(container.textContent).toBe("sky账本¥1,234.56")
  expect(container.querySelector("svg")).toBeTruthy()
  rerender(
    <AppContext.Provider
      value={{
        user: 1,
        update: vi.fn(),
        quick: vi.fn(),
        prefs: { ...defaults, hide_amounts: true, brand_mode: "text", brand_title: "家用" },
      }}
    >
      <BrandMark />
      <MoneyText value={123456} />
    </AppContext.Provider>,
  )
  expect(container.textContent).toBe("家用****")
  expect(container.querySelector("svg")).toBeNull()
})

it("断网后重放相同幂等键，隔离账户并在成功后清除", async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ id: 1 }))
  vi.stubGlobal("fetch", fetch)
  await record({ amount_cents: 29 }, 1, "abc")
  await flush(2)
  expect(fetch).toHaveBeenCalledTimes(1)
  await flush(1)
  await flush(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe("/api/v1/transactions")
    expect(init.headers.get("Idempotency-Key")).toBe("abc")
    expect(init.body).toBe('{"amount_cents":29}')
  }
})

it("服务端拒绝不入离线队列", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { message: "无效" } }, { status: 400 })))
  await expect(record({}, 1, "bad")).rejects.toThrow("无效")
  expect(localStorage.length).toBe(0)
})

it("AI 无效响应保留手填金额和备注", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("quick-entry")
          ? { draft: { amount_cents: 0 } }
          : { items: [{ id: 1, name: "默认", icon: "utensils", type: "expense" }] },
      ),
    ),
  )
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <Quick close={vi.fn()} />
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const input = await screen.findByPlaceholderText("0.00")
  const note = screen.getByLabelText("备注")
  fireEvent.change(input, { target: { value: "31.09" } })
  fireEvent.change(note, { target: { value: "手填" } })
  fireEvent.click(screen.getByText("AI 一句话 / 小票识别"))
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "午饭" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "识别" })).toBeTruthy())
  expect((input as HTMLInputElement).value).toBe("31.09")
  expect((note as HTMLInputElement).value).toBe("手填")
})

it("小组件只接收指定快记链接", async () => {
  const { isQuickUrl } = await import("./platform/bridge")
  expect(isQuickUrl("skyledger://quick-add")).toBe(true)
  expect(isQuickUrl("skyledger://ai-quick-entry")).toBe(true)
  expect(isQuickUrl("skyledger://quick-add?amount_cents=123")).toBe(false)
  expect(isQuickUrl("https://quick-add")).toBe(false)
})

it("快记支持算式金额、整数分、去重提交键与标签", async () => {
  const close = vi.fn()
  const fetch = vi.fn(async (url: string, _init: RequestInit) =>
    Response.json(
      url.endsWith("transactions")
        ? { id: 7 }
        : url.includes("tags")
          ? { items: [{ id: 1, name: "早饭" }] }
          : { items: [{ id: 4, name: "默认", icon: "wallet", type: "expense" }] },
    ),
  )
  vi.stubGlobal("fetch", fetch)
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <Quick close={close} />
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const amount = await screen.findByPlaceholderText("0.00")
  fireEvent.change(amount, { target: { value: "12.5+28" } })
  expect(screen.getByText("= ¥40.50")).toBeTruthy()
  fireEvent.click(screen.getByText("#早饭"))
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  const [, init] = fetch.mock.calls.find(([url]) => url.endsWith("transactions"))!
  expect(JSON.parse(String(init.body))).toEqual({
    type: "expense",
    amount_cents: 4050,
    account_id: 4,
    to_account_id: null,
    category_id: 4,
    tags: ["早饭"],
    occurred_on: todayISO(),
    remark: "",
    exclude_from_stats: false,
  })
  expect(new Headers(init.headers).get("Idempotency-Key")).toBeTruthy()
})

it("恢复备份直接发送原始文件，保留 int64 数据", async () => {
  const { api } = await import("./platform/bridge")
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }))
  vi.stubGlobal("fetch", fetch)
  const file = new File(['{"amount_cents":9007199254740993}'], "sky-ledger.json")
  await api("backup/restore", "POST", file)
  expect(fetch.mock.calls[0][1].body).toBe(file)
  expect(fetch.mock.calls[0][1].headers.get("Content-Type")).toBe("application/json")
})

it("分类构成图表支持跨月退款负净额行且仅将正支出绘入饼图", async () => {
  const { RoundedDonutChart } = await import("./components/bento/SmoothChart")
  const rows = [
    { category_id: 2, name: "B类", icon: "shopping-bag", amount_cents: 80, percent: 100, tx_count: 1 },
    { category_id: 1, name: "A类", icon: "shirt", amount_cents: -50, percent: 0, tx_count: 0 },
  ]
  const { container } = render(
    <MemoryRouter>
      <RoundedDonutChart rows={rows} size={140} />
    </MemoryRouter>,
  )
  expect(container.textContent).toContain("¥0.30")
})
