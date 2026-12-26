// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { AppContext, defaultPreferences } from "@/core"
import * as bookSession from "@/platform/bookSession"
import { MoreMenu } from "@/MoreMenu"
import { ToolPage } from "./ToolPage"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderMore(path: string, isMobile: boolean) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: defaultPreferences }}>
        <MoreMenu isMobile={isMobile} dark={false} />
      </AppContext.Provider>
    </MemoryRouter>,
  )
}

it("桌面端 MoreMenu 不含重复预算项、高亮 /liabilities，且家庭成员不显示不可用入口", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(false)
  renderMore("/liabilities", false)
  const trigger = screen.getByRole("button", { name: "更多" })
  expect(trigger.className).toContain("bg-[var(--accent-soft)]")
  fireEvent.keyDown(trigger, { key: "Enter" })
  expect(await screen.findByRole("menuitem", { name: "分期借贷" })).toBeTruthy()
  expect(screen.queryByRole("menuitem", { name: "预算" })).toBeNull()

  cleanup()
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  renderMore("/", false)
  expect(screen.queryByRole("button", { name: "更多" })).toBeNull()
})

it("移动端 MoreMenu 在 /settings 高亮，且家庭成员仅保留预算与设置外观", () => {
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  renderMore("/settings", true)
  const trigger = screen.getByRole("button", { name: "更多" })
  expect(trigger.className).toContain("bg-[var(--accent-soft)]")
  fireEvent.click(trigger)
  const drawer = within(screen.getByRole("dialog", { name: "更多" }))
  expect(drawer.getByRole("link", { name: /预算/ })).toBeTruthy()
  expect(drawer.getByRole("link", { name: /设置外观/ })).toBeTruthy()
  for (const label of ["物品药箱", "分期借贷", "月度报告", "功能中心"]) {
    expect(drawer.queryByRole("link", { name: new RegExp(label) })).toBeNull()
  }
})

it("关闭 AI 后 /tools/ask 的前往 AI 设置链接指向 /settings?focus=ai", () => {
  render(
    <MemoryRouter initialEntries={["/tools/ask"]}>
      <AppContext.Provider value={{ user: 1, update: vi.fn(), quick: vi.fn(), prefs: { ...defaultPreferences, ai_enabled: false } }}>
        <Routes>
          <Route path="/tools/*" element={<ToolPage />} />
        </Routes>
      </AppContext.Provider>
    </MemoryRouter>,
  )
  expect(screen.getByRole("link", { name: "前往 AI 设置" }).getAttribute("href")).toBe("/settings?focus=ai")
})
