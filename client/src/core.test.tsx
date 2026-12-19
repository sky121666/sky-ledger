// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { Car, Tag, Utensils } from "lucide-react"
import { cents, decimal, Context, defaults, client } from "./core"
import { smooth, resolveIcon, MoneyText, payload, BrandMark } from "./components/bento"
import { record, flush } from "./platform/bridge"
import { Quick } from "./features/ledger"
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
it("API 表单仅转换金额及数字 ID", () => {
  const f = new FormData()
  f.set("account_id", "9")
  f.set("amount_cents", "12.30")
  f.set("barcode", "001")
  expect(
    payload(f, [
      ["account_id", "账户"],
      ["amount_cents", "金额", "money"],
      ["barcode", "条码"],
    ]),
  ).toEqual({ account_id: 9, amount_cents: 1230, barcode: "001" })
})
it("平滑曲线经过拐点且无折线", () => {
  const path = smooth([
    [0, 0],
    [10, 20],
    [20, 0],
  ])
  expect(path.match(/C/g)).toHaveLength(2)
  expect(path).toContain("10,20C")
  expect(path).not.toMatch(/[LNaI]/)
})
it("图标兼容旧分类", () => {
  expect(resolveIcon("🚗")).toBe(Car)
  expect(resolveIcon("🍽️")).toBe(Utensils)
  expect(resolveIcon("unknown")).toBe(Tag)
})
it("品牌切换与全局金额遮罩", () => {
  const { container, rerender } = render(
    <>
      <BrandMark />
      <MoneyText value={123456} />
    </>,
  )
  expect(container.textContent).toBe("sky账本¥1,234.56")
  expect(container.querySelector("svg")).toBeTruthy()
  rerender(
    <Context.Provider
      value={{
        user: 1,
        update: vi.fn(),
        quick: vi.fn(),
        prefs: { ...defaults, hide_amounts: true, brand_mode: "text", brand_title: "家用" },
      }}
    >
      <BrandMark />
      <MoneyText value={123456} />
    </Context.Provider>,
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
        url.endsWith("quick-entry") ? { draft: { amount_cents: 0 } } : { items: [{ id: 1, name: "默认" }] },
      ),
    ),
  )
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <Quick close={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const input = await screen.findByPlaceholderText("0.00"),
    note = screen.getByLabelText(/备注/)
  fireEvent.change(input, { target: { value: "31.09" } })
  fireEvent.change(note, { target: { value: "手填" } })
  fireEvent.click(screen.getByText("识别文字或小票"))
  await waitFor(() => expect(screen.getByText("识别文字或小票")).toBeTruthy())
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
it("快记提交整数分、去重提交键和业务日期", async () => {
  const close = vi.fn()
  const fetch = vi.fn(async (url: string, _init: RequestInit) =>
    Response.json(url.endsWith("transactions") ? { id: 7 } : { items: [{ id: 4, name: "默认" }] }),
  )
  vi.stubGlobal("fetch", fetch)
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <Quick close={close} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.change(await screen.findByPlaceholderText("0.00"), { target: { value: "0.29" } })
  fireEvent.change(screen.getByLabelText("业务日期"), { target: { value: "2026-02-16" } })
  fireEvent.change(screen.getByLabelText(/标签/), { target: { value: "早饭，出差" } })
  fireEvent.click(screen.getByText("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  const [, init] = fetch.mock.calls.find(([url]) => url.endsWith("transactions"))!
  expect(JSON.parse(String(init.body))).toEqual({
    type: "expense",
    amount_cents: 29,
    occurred_on: "2026-02-16",
    account_id: 4,
    category_id: 4,
    tags: ["早饭", "出差"],
    remark: "",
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
