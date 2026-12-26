// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import { Settings } from "./Page"

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [] })))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderSettings(initialEntry = "/settings", customPrefs = defaults) {
  const update = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AppContext.Provider value={{ user: 1, prefs: customPrefs, update, quick: vi.fn() }}>
          <Routes>
            <Route path="/settings" element={<Settings />} />
            <Route path="/tools" element={<div>TOOLS_HUB</div>} />
            <Route path="/tools/:key" element={<div>TOOL_ROUTE:{initialEntry}</div>} />
          </Routes>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return { update }
}

it("渲染全端统一主题工作台与三张摘要卡，不再包含旧分组 Tab 与背景色调切换", () => {
  renderSettings()
  expect(screen.getByText("全端统一主题")).toBeTruthy()
  expect(screen.getByText("账号与安全")).toBeTruthy()
  expect(screen.getByText("AI 助手")).toBeTruthy()
  expect(screen.getByText("数据与备份")).toBeTruthy()
  expect(screen.queryByRole("tablist", { name: "设置分组" })).toBeNull()
  expect(screen.queryByText("背景色调")).toBeNull()
  expect(screen.queryByText("扩展模块")).toBeNull()
})

it("支持切换精选颜色主题并打开主题工坊进行自定义配色", async () => {
  const { update } = renderSettings()
  fireEvent.click(screen.getByRole("button", { name: "主题：北境钴蓝" }))
  expect(update).toHaveBeenCalledWith(expect.objectContaining({
    accent: "#2563eb",
    color_theme: expect.objectContaining({ id: "nordic-cobalt", name: "北境钴蓝" }),
  }))

  fireEvent.click(screen.getByRole("button", { name: /主题工坊/ }))
  expect(await screen.findByRole("dialog", { name: "主题工坊" })).toBeTruthy()
  fireEvent.change(screen.getByLabelText("主强调色 HEX"), { target: { value: "7c3aed" } })
  fireEvent.click(screen.getByRole("button", { name: "保存并应用主题" }))
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
    accent: "#7c3aed",
    color_theme: expect.objectContaining({ accent: "#7c3aed" }),
  }))
})

it("点击一级摘要行在二级抽屉打开对应配置，不再平铺长表单", async () => {
  renderSettings()
  fireEvent.click(screen.getByRole("button", { name: /备份与恢复/ }))
  expect(await screen.findByRole("dialog", { name: "本地备份与重置" })).toBeTruthy()
  expect(screen.getByRole("button", { name: "导出备份" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})

it.each([
  ["/settings?tab=catalog", "TOOL_ROUTE:/settings?tab=catalog"],
  ["/settings?tab=rules", "TOOL_ROUTE:/settings?tab=rules"],
  ["/settings?tab=webhooks", "TOOL_ROUTE:/settings?tab=webhooks"],
  ["/settings?tab=notifications", "TOOL_ROUTE:/settings?tab=notifications"],
  ["/settings?tab=books", "TOOL_ROUTE:/settings?tab=books"],
  ["/settings?tab=remote", "TOOL_ROUTE:/settings?tab=remote"],
  ["/settings?tab=devices", "TOOL_ROUTE:/settings?tab=devices"],
  ["/settings?tab=extensions", "TOOLS_HUB"],
])("旧链接 %s 自动重定向至功能中心", async (entry, marker) => {
  renderSettings(entry)
  expect(await screen.findByText(marker)).toBeTruthy()
})

it.each([
  ["/settings?tab=home", "首页与卡片样式"],
  ["/settings?tab=data", "本地备份与重置"],
  ["/settings?tab=account", "账号与密码"],
  ["/settings?tab=ai", "模型服务"],
])("旧链接 %s 直接打开对应二级抽屉", async (entry, dialogTitle) => {
  renderSettings(entry)
  expect(await screen.findByRole("dialog", { name: dialogTitle })).toBeTruthy()
})
