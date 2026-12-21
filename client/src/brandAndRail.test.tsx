// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { AppContext, defaultPreferences } from "./core"
import { BrandMark } from "./components/bento"
import { readBootPrefs, writeBootPrefs } from "./lib/bootCache"

afterEach(() => {
  cleanup()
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
