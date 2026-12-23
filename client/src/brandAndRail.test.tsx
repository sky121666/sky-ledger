// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import * as books from "@/features/books"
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
  const { container, rerender } = render(
    <AppContext.Provider
      value={{
        user: 1,
        update: vi.fn(),
        quick: vi.fn(),
        prefs: { ...defaultPreferences, brand_icon: "wallet", brand_title: "家庭账本" },
      }}
    >
      <BrandMark />
    </AppContext.Provider>,
  )
  expect(container.textContent).toBe("家庭账本")
  expect(container.querySelector("svg")).toBeTruthy()

  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  rerender(
    <AppContext.Provider
      value={{
        user: 1,
        update: vi.fn(),
        quick: vi.fn(),
        prefs: { ...defaultPreferences, brand_icon: png, brand_title: "家庭账本" },
      }}
    >
      <BrandMark collapsed />
    </AppContext.Provider>,
  )
  const img = container.querySelector("img")
  expect(img?.getAttribute("src")).toBe(png)

  rerender(
    <AppContext.Provider
      value={{
        user: 1,
        update: vi.fn(),
        quick: vi.fn(),
        prefs: { ...defaultPreferences, brand_mode: "text", brand_title: "小钱袋" },
      }}
    >
      <BrandMark collapsed />
    </AppContext.Provider>,
  )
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
