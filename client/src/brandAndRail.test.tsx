// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { TipProvider } from "@/components/ui"
import { Navigation } from "./Navigation"
import { RailSidebar } from "./RailSidebar"
import { MemoryRouter } from "react-router-dom"
import * as books from "@/features/books"
import * as bookSession from "@/platform/bookSession"
import { BookSwitcher } from "./BookSwitcher"
import { AppContext, defaultPreferences } from "./core"
import { BrandMark } from "./components/bento"
import { readBootPrefs, writeBootPrefs } from "./lib/bootCache"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it("BrandMark 支持预设图标、自定义位图与侧栏收起首字徽标", () => {
  const wrap = (prefs: Partial<typeof defaultPreferences>, collapsed = false) => (
    <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaultPreferences, ...prefs } }}>
      <BrandMark collapsed={collapsed} />
    </AppContext.Provider>
  )
  const { container, rerender } = render(wrap({ brand_icon: "wallet", brand_title: "家庭账本" }))
  expect(container.textContent).toBe("家庭账本")
  expect(container.querySelector("svg")).toBeTruthy()
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  rerender(wrap({ brand_icon: png, brand_title: "家庭账本" }, true))
  expect(container.querySelector("img")?.getAttribute("src")).toBe(png)
  rerender(wrap({ brand_mode: "text", brand_title: "小钱袋" }, true))
  expect(container.textContent).toBe("小")
  expect(container.querySelector("svg")).toBeNull()
})

it("bootCache 兼容旧偏好缓存并持久化 brand_icon 与 rail_collapsed", () => {
  const { brand_icon: _i, rail_collapsed: _c, ...legacy } = defaultPreferences
  localStorage.setItem("sky_prefs_v2", JSON.stringify(legacy))
  expect(readBootPrefs()?.brand_icon).toBe("bento")
  expect(readBootPrefs()?.rail_collapsed).toBe(false)

  writeBootPrefs({ ...defaultPreferences, brand_icon: "piggy-bank", rail_collapsed: true })
  expect(readBootPrefs()?.brand_icon).toBe("piggy-bank")
  expect(readBootPrefs()?.rail_collapsed).toBe(true)
})

it("打开切换菜单才加载账本，切换受阻时保留菜单与错误", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const list = vi.spyOn(books, "listBooks").mockResolvedValue({
    current_id: "main",
    items: [
      { id: "main", name: "主账本", role: "owner", kind: "personal" },
      { id: "a".repeat(32), name: "差旅", role: "owner", kind: "work" },
    ],
  })
  const change = vi.spyOn(books, "switchBook").mockRejectedValue(Error("仍有待同步记录"))
  render(<MemoryRouter><BookSwitcher /></MemoryRouter>)
  expect(list).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole("button", { name: /切换账本/ }), { key: "Enter" })
  const item = await screen.findByRole("menuitem", { name: /差旅/ })
  expect(list).toHaveBeenCalledTimes(1)
  fireEvent.click(item)
  expect((await screen.findByRole("alert")).textContent).toBe("仍有待同步记录")
  expect(change).toHaveBeenCalledWith("a".repeat(32), expect.any(Function))
  expect(screen.getByRole("menuitem", { name: "管理账本" }).getAttribute("href")).toBe("/tools/books")
})

const bank = { id: 1, name: "工资卡", type: "bank", balance_cents: 123456 }
const credit = { id: 2, name: "信用卡", type: "credit", balance_cents: 7890 }

function renderRail(items: (typeof bank & { is_archived?: boolean })[], initialEntry = "/accounts?account_id=2") {
  const client = new QueryClient()
  client.setQueryData(["accounts?include_archived=false"], { items })
  const view = (overrides = {}) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaultPreferences, ...overrides } }}>
          <TipProvider><RailSidebar dark={false} /></TipProvider>
        </AppContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(view())
  return (prefs: Partial<typeof defaultPreferences>) => rerender(view(prefs))
}

it("账户树独立于九项侧栏导航，支持分组折叠、扩展工具直达、成员权限与收起侧栏", () => {
  const setPrefs = renderRail([bank, credit])
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(nav.getAllByRole("link")).toHaveLength(9)
  expect(nav.getByRole("link", { name: "物品" }).getAttribute("href")).toBe("/inventory")
  expect(nav.getByRole("link", { name: "分期与借条" }).getAttribute("href")).toBe("/tools/liabilities")
  expect(nav.getByRole("link", { name: "功能中心" }).getAttribute("href")).toBe("/tools")
  const tree = within(screen.getByRole("region", { name: "我的账户" }))
  const overview = tree.getByRole("button", { name: /账户概览/ })
  expect(overview.getAttribute("aria-expanded")).toBe("false")
  expect(overview.textContent).toContain("2")
  expect(tree.queryByRole("button", { name: "资产账户" })).toBeNull()
  fireEvent.click(overview)
  expect(overview.getAttribute("aria-expanded")).toBe("true")
  const assets = tree.getByRole("button", { name: "资产账户" })
  const debts = tree.getByRole("button", { name: "信用与负债" })
  expect(tree.getByRole("link", { name: /工资卡/ }).getAttribute("href")).toBe("/accounts?account_id=1")
  const card = tree.getByRole("link", { name: /信用卡/ })
  expect(card.getAttribute("href")).toBe("/accounts?account_id=2")
  expect(card.getAttribute("aria-current")).toBeNull()
  expect(card.classList.contains("bg-[var(--slot)]")).toBe(true)
  expect(tree.getByText("¥1,234.56")).toBeTruthy()
  const debtAmt = tree.getByText("−¥78.90")
  expect(debtAmt.className).toContain("text-[var(--danger)]")

  fireEvent.click(assets)
  expect(assets.getAttribute("aria-expanded")).toBe("false")
  expect(tree.queryByText("工资卡")).toBeNull()
  expect(debts.getAttribute("aria-expanded")).toBe("true")
  fireEvent.click(assets)
  expect(assets.getAttribute("aria-expanded")).toBe("true")
  expect(tree.getByText("工资卡")).toBeTruthy()

  setPrefs({ hide_amounts: true })
  expect(tree.getAllByText("••••")).toHaveLength(2)
  expect(tree.queryByText("−¥78.90")).toBeNull()
  setPrefs({ rail_collapsed: true })
  expect(screen.queryByRole("region", { name: "我的账户" })).toBeNull()
  expect(nav.getAllByRole("link")).toHaveLength(9)
  for (const [name, href] of [["功能中心", "/tools"], ["物品", "/inventory"], ["分期与借条", "/tools/liabilities"]]) {
    expect(nav.getByRole("link", { name }).getAttribute("href")).toBe(href)
  }
})

it("侧栏在 /tools/liabilities 下仅高亮分期与借条，成员隐藏所有者扩展工具", () => {
  renderRail([bank], "/tools/liabilities")
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(nav.getByRole("link", { name: "分期与借条" }).getAttribute("aria-current")).toBe("page")
  expect(nav.getByRole("link", { name: "功能中心" }).getAttribute("aria-current")).toBeNull()
  cleanup()
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  renderRail([bank], "/")
  const memberNav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(memberNav.getAllByRole("link")).toHaveLength(6)
  for (const name of ["功能中心", "物品", "分期与借条"]) expect(memberNav.queryByRole("link", { name })).toBeNull()
})

it("账户树过滤归档账户，前六项同类时给另一组保留一个位置", () => {
  const banks = Array.from({ length: 6 }, (_, i) => ({ ...bank, id: i + 3, name: `银行卡${i}` }))
  renderRail([{ ...bank, is_archived: true }, ...banks, credit])
  const tree = within(screen.getByRole("region", { name: "我的账户" }))
  fireEvent.click(tree.getByRole("button", { name: /账户概览/ }))
  expect(tree.queryByText("工资卡")).toBeNull()
  expect(tree.getAllByRole("link", { name: /银行卡/ })).toHaveLength(5)
  expect(tree.getByText("信用卡")).toBeTruthy()
  expect(tree.getByRole("link", { name: "全部 7 个账户" }).getAttribute("href")).toBe("/accounts")
})

it("手机主导航保留五格顺序，中央记一笔直接打开编辑器", () => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(max-width: 767px)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const update = vi.fn()
  const quick = vi.fn()
  render(
    <MemoryRouter initialEntries={["/ledger"]}>
      <AppContext.Provider value={{ user: 1, update, quick, prefs: defaultPreferences }}>
        <TipProvider><Navigation dark={false} /></TipProvider>
      </AppContext.Provider>
    </MemoryRouter>,
  )
  const nav = screen.getByRole("navigation", { name: "主导航" })
  const controls = Array.from(nav.querySelectorAll("a, button"))
  expect(controls.map(el => el.getAttribute("aria-label") ?? el.textContent)).toEqual(["首页", "明细", "记一笔", "账户", "统计"])
  expect(controls[1].getAttribute("aria-current")).toBe("page")
  fireEvent.click(controls[2])
  expect(quick).toHaveBeenCalledTimes(1)
  vi.stubGlobal("scrollY", 100)
  fireEvent.scroll(window)
  expect(nav.dataset.folded).toBeUndefined()
  expect(document.querySelector(".sky-dock-fade")?.getAttribute("aria-hidden")).toBe("true")
  expect(nav.querySelectorAll("a, button")).toHaveLength(5)
  fireEvent.click(screen.getByRole("button", { name: "更多" }))
  const drawer = within(screen.getByRole("dialog", { name: "更多" }))
  for (const label of ["预算", "物品药箱", "分期与借条", "财务报告", "功能中心", "设置外观"]) {
    expect(drawer.getByRole("link", { name: new RegExp(label) })).toBeTruthy()
  }
  for (const [mode, name] of Object.entries({ light: "浅色", dark: "深色", system: "系统" })) {
    fireEvent.click(drawer.getByRole("button", { name }))
    expect(update).toHaveBeenLastCalledWith({ color_mode: mode })
  }
})

it("顶栏跟随滚动切换层次，显示命令快捷键并标记当前设置页", () => {
  const onOpenCommand = vi.fn()
  vi.stubGlobal("scrollY", 7)
  const { container } = render(
    <MemoryRouter initialEntries={["/settings"]}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaultPreferences, nav_mode: "top" } }}>
        <TipProvider><Navigation dark={false} onOpenCommand={onOpenCommand} /></TipProvider>
      </AppContext.Provider>
    </MemoryRouter>,
  )
  const header = container.querySelector(".sky-header-wrap")!
  expect(header.getAttribute("data-scrolled")).toBe("true")
  for (const y of [6, 24, 0]) {
    vi.stubGlobal("scrollY", y)
    fireEvent.scroll(window)
    expect(header.getAttribute("data-scrolled")).toBe(y === 24 ? "true" : null)
  }
  const command = screen.getByRole("button", { name: "搜索与命令面板" })
  expect(command.textContent).toContain("⌘K")
  fireEvent.click(command)
  expect(onOpenCommand).toHaveBeenCalledTimes(1)
  expect(screen.getByRole("button", { name: "通知中心" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "设置与外观" }).getAttribute("aria-current")).toBe("page")
})
