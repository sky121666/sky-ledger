// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { AppContext, defaultPreferences } from "@/core"
import { ACCENT_PRESETS, applyAccentVars, contrastRatio } from "@/lib/accentTheme"
import { applyColorThemeVars, clearColorThemeVars, DEFAULT_THEME_PREVIEW, THEME_PRESETS } from "@/lib/colorTheme"
import { ThemeStudioPanel } from "./ThemeStudioPanel"

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.dark
  clearColorThemeVars(document.documentElement)
  vi.unstubAllGlobals()
})

it("通过 AI 生成主题并实时应用到页面 CSS 变量后保存", async () => {
  const generated = {
    id: "ai",
    name: "京都抹茶书房",
    surface_tint: "#a6b89e",
    accent: "#3d6b4f",
    income: "#1b8759",
    expense: "#c6503a",
    warn: "#c68b23",
    chart: "#425e4f",
  }
  const fetchMock = vi.fn().mockResolvedValueOnce(
    Response.json({ source: "ai", theme: generated, rationale: "低饱和青竹底色与苔藓绿主色" }),
  )
  vi.stubGlobal("fetch", fetchMock)

  const update = vi.fn()
  const onClose = vi.fn()
  render(
    <AppContext.Provider value={{ user: 1, prefs: defaultPreferences, update, quick: vi.fn() }}>
      <ThemeStudioPanel onClose={onClose} />
    </AppContext.Provider>,
  )

  fireEvent.click(screen.getByRole("button", { name: "京都抹茶书房" }))
  expect(await screen.findByText("AI 定制")).toBeTruthy()
  expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#3d6b4f")
  expect(document.documentElement.style.getPropertyValue("--income")).toBe("#1b8759")
  expect(document.documentElement.style.getPropertyValue("--danger")).toBe("#c6503a")

  fireEvent.click(screen.getByRole("button", { name: "保存并应用主题" }))
  await waitFor(() => {
    expect(update).toHaveBeenCalledWith({ color_theme: generated, accent: "#3d6b4f" })
  })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it("恢复默认时清空 color_theme 并回到默认翡翠主题", () => {
  const update = vi.fn()
  const onClose = vi.fn()
  render(
    <AppContext.Provider value={{ user: 1, prefs: { ...defaultPreferences, color_theme: THEME_PRESETS[0] }, update, quick: vi.fn() }}>
      <ThemeStudioPanel onClose={onClose} />
    </AppContext.Provider>,
  )

  fireEvent.click(screen.getByRole("button", { name: "恢复默认" }))
  expect(update).toHaveBeenCalledWith({ color_theme: null, accent: "emerald" })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it("预览监听 data-dark 切换并动态派生 --liquid-glass-bg 与 >=4.5:1 的 --on", async () => {
  render(
    <AppContext.Provider value={{ user: 1, prefs: { ...defaultPreferences, color_theme: THEME_PRESETS[0] }, update: vi.fn(), quick: vi.fn() }}>
      <ThemeStudioPanel onClose={vi.fn()} />
    </AppContext.Provider>,
  )
  const root = document.documentElement
  expect(root.style.getPropertyValue("--liquid-glass-bg")).toBe("rgba(255, 255, 255, 0.72)")
  root.dataset.dark = "true"
  await waitFor(() => {
    expect(root.style.getPropertyValue("--liquid-glass-bg")).not.toBe("rgba(255, 255, 255, 0.72)")
  })
  for (const dark of [false, true]) {
    for (const preset of [DEFAULT_THEME_PREVIEW, ...THEME_PRESETS]) {
      applyColorThemeVars(root, preset, preset.accent, dark)
      const cr = contrastRatio(root.style.getPropertyValue("--accent"), root.style.getPropertyValue("--on"))
      expect(cr).toBeGreaterThanOrEqual(4.5)
    }
    for (const preset of ACCENT_PRESETS) {
      if (preset.mono) continue
      applyAccentVars(root, preset.hex, dark)
      const cr = contrastRatio(root.style.getPropertyValue("--accent"), root.style.getPropertyValue("--on"))
      expect(cr).toBeGreaterThanOrEqual(4.5)
    }
  }
})
