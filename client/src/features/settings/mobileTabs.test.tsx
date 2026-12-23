// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { Settings } from "./Page"

vi.mock("./DataBackupCard", () => ({ DataBackupCard: () => <div>备份与恢复</div> }))
vi.mock("./DuplicateIgnoreRulesCard", () => ({ DuplicateIgnoreRulesCard: () => null }))
vi.mock("./AppearanceBentoCard", () => ({ AppearanceBentoCard: () => null }))

vi.mock("./ExtensionsTab", () => ({
  EmbeddedSettingTool: () => null,
  ExtensionsPanel: () => <a href="#/tools">功能中心</a>,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// jsdom 不计算布局。每项宽 100、间隔 10，分组栏在页面左侧留白 40。
function mockLayout(width = 320) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.firstElementChild?.getAttribute("role") === "tablist") return new DOMRect(40, 100, width, 36)
    if (this.getAttribute("role") === "tab") {
      const list = this.parentElement!
      const index = Array.from(list.children).indexOf(this)
      return new DOMRect(40 + index * 110 - list.parentElement!.scrollLeft, 100, 100, 36)
    }
    return new DOMRect()
  })
}

function settings(key: number) {
  return (
    <MemoryRouter initialEntries={["/settings?tab=data"]}>
      <a href="#outside">外链</a>
      <Settings key={key} />
    </MemoryRouter>
  )
}

const row = () => screen.getByRole("tablist", { name: "设置分组" }).parentElement!
const backup = () => screen.getByRole("tab", { name: "数据与备份", selected: true })

it("直接打开备份及恢复后重新挂载时，当前分组完整可见", () => {
  mockLayout()
  const view = render(settings(1))
  const checkVisible = () => {
    expect(screen.getByText("备份与恢复")).toBeTruthy()
    const item = backup().getBoundingClientRect()
    const viewport = row().getBoundingClientRect()
    expect(item.left).toBeGreaterThanOrEqual(viewport.left)
    expect(item.right).toBeLessThanOrEqual(viewport.right)
    expect(document.activeElement).toBe(document.body)
  }
  checkVisible()
  view.rerender(settings(2))
  checkVisible()
})

it("切换分组只修正横向遮挡，不抢焦点或重排已经可见的选项", () => {
  mockLayout()
  render(settings(1))
  const viewport = row()
  viewport.scrollLeft = 55
  viewport.scrollTop = 13
  const link = screen.getByRole("link", { name: "外链" })
  link.focus()
  const appearance = screen.getByRole("tab", { name: "外观与显示" })
  fireEvent.click(appearance)
  expect(appearance.getBoundingClientRect().left).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().left)
  viewport.scrollLeft = 730
  fireEvent.click(screen.getByRole("tab", { name: "数据与备份" }))
  expect(backup()).toBeTruthy()
  expect(viewport.scrollLeft).toBe(730)
  expect(viewport.scrollTop).toBe(13)
  expect(document.activeElement).toBe(link)
})

it("桌面端隐藏分组栏时不滚动", () => {
  mockLayout(0)
  render(settings(1))
  expect(row().scrollLeft).toBe(0)
})

it("切换到扩展模块后显示功能中心入口", () => {
  render(settings(1))
  expect(screen.queryByRole("link", { name: "功能中心" })).toBeNull()
  fireEvent.click(screen.getByRole("tab", { name: "扩展模块" }))
  expect(screen.getByRole("link", { name: "功能中心" }).getAttribute("href")).toBe("#/tools")
})
