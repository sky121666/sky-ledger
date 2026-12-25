// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { AppContext, defaults } from "@/core"
import * as bookSession from "@/platform/bookSession"
import { toast } from "sonner"
import { ToolHub } from "./ToolHub"

vi.mock("@/tools/modules", () => {
  const keys = [
    "liabilities/tool", "ledger/tool", "rules/tool", "plans/index", "insights/index",
    "history/index", "assets/index", "bank/index", "cards/index", "splits/index",
    "sharing/index", "remote/index", "yearly/index", "books/tool", "devices/index", "shopping/index",
  ]
  return {
    modules: Object.fromEntries(keys.map((path) => [`../features/${path}.ts`, vi.fn(async () => ({}))])),
  }
})

function renderHub(pinned_tools: string[] = ["ask", "cards", "bank", "report"]) {
  const update = vi.fn()
  const prefs = { ...defaults, pinned_tools }
  render(
    <AppContext.Provider value={{ user: 1, prefs, update, quick: vi.fn() }}>
      <MemoryRouter initialEntries={["/tools"]}>
        <ToolHub />
      </MemoryRouter>
    </AppContext.Provider>,
  )
  return { update }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)",
    addEventListener() {}, removeEventListener() {},
  }))
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(false)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("常用功能与普通分类同时展示，普通分类中被固定的工具带标记", () => {
  renderHub()
  const pinnedRegion = screen.getByRole("region", { name: "常用功能" })
  const catalogEl = document.querySelector("[data-tool-catalog]") as HTMLElement
  expect(within(pinnedRegion).getAllByRole("link").map((el) => el.getAttribute("href"))).toEqual([
    "/tools/ask", "/tools/cards", "/tools/bank", "/tools/report",
  ])
  for (const name of ["智能查账", "信用卡账单", "导入账单", "月度报告"]) {
    expect(within(catalogEl).getByRole("link", { name }).getAttribute("data-pinned")).toBe("true")
  }
  expect(within(catalogEl).getByRole("link", { name: "记账模板" }).getAttribute("data-pinned")).toBeNull()
})

it("编辑态可移除和添加常用功能，点击完成一次保存", () => {
  const { update } = renderHub()
  fireEvent.click(screen.getByRole("button", { name: "编辑" }))
  const pinnedRegion = screen.getByRole("region", { name: "常用功能" })
  const catalogEl = document.querySelector("[data-tool-catalog]") as HTMLElement

  expect(within(pinnedRegion).getByText("4/8")).toBeTruthy()
  fireEvent.click(within(pinnedRegion).getByRole("button", { name: "从常用移除 信用卡账单" }))
  expect(within(pinnedRegion).getByText("3/8")).toBeTruthy()
  fireEvent.click(within(catalogEl).getByRole("button", { name: "添加到常用 记账模板" }))
  expect(within(pinnedRegion).getByText("4/8")).toBeTruthy()
  expect(update).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole("button", { name: "完成" }))
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith({ pinned_tools: ["ask", "bank", "report", "templates"] })
})

it("编辑态点击取消放弃修改，不触发保存", () => {
  const { update } = renderHub()
  fireEvent.click(screen.getByRole("button", { name: "编辑" }))
  fireEvent.click(screen.getByRole("button", { name: "从常用移除 智能查账" }))
  fireEvent.click(screen.getByRole("button", { name: "取消" }))
  expect(update).not.toHaveBeenCalled()
  expect(within(screen.getByRole("region", { name: "常用功能" })).getAllByRole("link")).toHaveLength(4)
})

it("最多固定 8 项常用功能并给出提示，也支持清空全部", () => {
  const toastSpy = vi.spyOn(toast, "success").mockImplementation(() => "")
  const { update } = renderHub(["ask", "bank", "report", "yearly", "templates", "recurring", "subscriptions", "shopping"])
  fireEvent.click(screen.getByRole("button", { name: "编辑" }))
  fireEvent.click(screen.getByRole("button", { name: "添加到常用 信用卡账单" }))
  expect(toastSpy).toHaveBeenCalledWith("最多固定 8 项常用功能")

  const pinnedRegion = screen.getByRole("region", { name: "常用功能" })
  for (const btn of [...within(pinnedRegion).getAllByRole("button", { name: /^从常用移除 / })]) {
    fireEvent.click(btn)
  }
  expect(within(pinnedRegion).getByText("点击下方任意工具上的 + 添加到常用")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "完成" }))
  expect(update).toHaveBeenCalledWith({ pinned_tools: [] })
})

it("空常用状态显示引导文案，家庭成员不显示编辑按钮", () => {
  const { update: _u } = renderHub([])
  expect(screen.getByText("暂未固定常用功能")).toBeTruthy()
  expect(screen.getByRole("button", { name: "去添加" })).toBeTruthy()

  cleanup()
  vi.spyOn(bookSession, "isBookMember").mockReturnValue(true)
  renderHub([])
  expect(screen.queryByRole("button", { name: "编辑" })).toBeNull()
  expect(screen.queryByRole("button", { name: "去添加" })).toBeNull()
})
