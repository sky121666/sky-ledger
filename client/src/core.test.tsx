// @vitest-environment jsdom
import { expect, it, vi } from "vitest"
import { render } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { Car, Tag, Utensils } from "lucide-react"
import { cents, decimal, evalMoneyCents, hasArithmeticOp, AppContext, defaults } from "./core"
import { resolveIcon, MoneyText, BrandMark, RankList, RoundedDonutChart } from "./components/bento"
import { record, flush } from "./platform/bridge"
import "@/test/coreUi"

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

it("环图跳过退款后仍与对应排行和图标同色，单色模式沿用原排名透明度", () => {
  const rows = ["car", "🍽️", "home"].map((icon, i) => ({
    icon, category_id: i + 1, name: icon, amount_cents: i ? 100 : -50, percent: 50,
  }))
  const charts = <><RankList rows={rows} /><RoundedDonutChart rows={rows} /></>
  const { container, rerender } = render(charts)
  const sector = () => container.querySelector(".sky-chart-pie-sector path")
  const tint = container.querySelectorAll<HTMLElement>(".rank-bar-fill")[1].style
  expect(tint.getPropertyValue("--bar-tint")).toBe("var(--tone-amber)")
  expect(container.querySelectorAll<HTMLElement>(".entity-icon")[1].style.getPropertyValue("--icon-tint")).toBe("var(--tone-amber)")
  expect(container.querySelectorAll<HTMLElement>(".entity-icon")[1].style.getPropertyValue("--icon-bg")).toBe("var(--tone-amber-bg)")
  expect(sector()?.getAttribute("fill")).toBe("var(--tone-amber)")
  rerender(<AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaults, accent: "mono" } }}>
    {charts}
  </AppContext.Provider>)
  expect(sector()?.getAttribute("fill")).toBe("var(--ink)")
  expect(sector()?.getAttribute("fill-opacity")).toBe(tint.getPropertyValue("--mono-opacity"))
})

it("大号金额将正负号与币种合并，滚动时保留完整金额", () => {
  const { container, rerender } = render(<MoneyText big signed value={-123456} />)
  expect(container.textContent).toBe("−¥1,234.56")
  expect(container.querySelector("strong > span")?.textContent).toBe("−¥")
  rerender(<MoneyText big signed value={123457} />)
  expect(container.textContent).toBe("+¥1,234.57")
  expect(container.querySelector("strong > span")?.textContent).toBe("+¥")
  expect(container.querySelector(".digit-wheel.is-up")?.textContent).toBe("7")
  expect(container.querySelector<HTMLElement>(".digit-wheel.is-up")?.dataset.prev).toBe("6")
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
  expect(container.textContent).toBe("家用••••")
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

it("小组件只接收指定快记链接", async () => {
  const { isQuickUrl } = await import("./platform/bridge")
  expect(isQuickUrl("skyledger://quick-add")).toBe(true)
  expect(isQuickUrl("skyledger://ai-quick-entry")).toBe(true)
  expect(isQuickUrl("skyledger://quick-add?amount_cents=123")).toBe(false)
  expect(isQuickUrl("https://quick-add")).toBe(false)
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
