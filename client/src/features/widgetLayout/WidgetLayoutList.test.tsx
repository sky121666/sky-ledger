// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import { Settings } from "@/features/settings"
import { Layout } from "@/features/workspace"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each(["设置页", "首页抽屉"])("%s 可调整相同的卡片顺序和显示状态", (entry) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  const update = vi.fn()
  render(
    <MemoryRouter initialEntries={["/settings?tab=home"]}>
      <AppContext.Provider value={{
        user: 1, prefs: { ...defaults, bento_widgets: ["recent", "budget"] }, update, quick: vi.fn(),
      }}>
        {entry === "设置页" ? <Settings /> : <Layout />}
      </AppContext.Provider>
    </MemoryRouter>,
  )
  if (entry === "首页抽屉") fireEvent.click(screen.getByRole("button", { name: "布局" }))
  fireEvent.click(screen.getByRole("button", { name: "下移最近交易" }))
  expect(update).toHaveBeenLastCalledWith({ bento_widgets: ["budget", "recent"] })
  fireEvent.click(screen.getByRole("switch", { name: "本月预算", checked: true }))
  expect(update).toHaveBeenLastCalledWith({ bento_widgets: ["recent"] })
})
