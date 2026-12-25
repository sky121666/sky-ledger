// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/settings?tab=home"]}>
        <AppContext.Provider value={{
          user: 1, prefs: { ...defaults, bento_widgets: ["recent", "budget"] }, update, quick: vi.fn(),
        }}>
          {entry === "设置页" ? <Settings /> : <Layout />}
        </AppContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  if (entry === "首页抽屉") fireEvent.click(screen.getByRole("button", { name: "布局" }))
  fireEvent.click(screen.getByRole("button", { name: "下移最近交易" }))
  expect(update).toHaveBeenLastCalledWith({ bento_widgets: ["budget", "recent"] })
  fireEvent.click(screen.getByRole("switch", { name: "本月预算", checked: true }))
  expect(update).toHaveBeenLastCalledWith({ bento_widgets: ["recent"] })
  const disabledRow = screen.getByRole("switch", { name: "储蓄目标", checked: false }).closest('[class*="grid"], div.flex')
  expect(disabledRow?.parentElement?.querySelector('span[aria-hidden="true"].block.h-9.w-7')).toBeTruthy()
})
