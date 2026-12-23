// @vitest-environment jsdom
import { mount, viewport } from "@/test/toolPage"
import { expect, it, vi } from "vitest"
import { fireEvent, screen, within } from "@testing-library/react"
import { CommandPalette } from "@/components/bento/CommandPalette"
import { client } from "@/core"
import { Navigation } from "@/Navigation"

const primaryLinks = ["首页", "明细", "账户", "统计", "预算"]
const extensionLinks = ["负债借贷", "物品药箱", "功能中心"]

it.each([390, 1024])("宽度 %i 的主导航按屏幕大小展示常用入口", async (width) => {
  viewport(width)
  const quick = mount("/", <Navigation dark={false} />)
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  if (width === 1024) {
    expect(nav.getAllByRole("link")).toHaveLength(5)
    for (const name of primaryLinks) expect(nav.getByRole("link", { name })).toBeTruthy()
    expect(nav.queryByRole("button", { name: "更多" })).toBeNull()
    return
  }
  expect(nav.getByRole("link", { name: "明细" })).toBeTruthy()
  fireEvent.click(nav.getByRole("button", { name: "记一笔" }))
  expect(quick).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(nav.getByRole("button", { name: "更多" }), { key: "Enter" })
  const menu = within(await screen.findByRole("menu"))
  for (const name of ["统计", "预算", "设置外观"]) expect(menu.getByRole("menuitem", { name })).toBeTruthy()
  for (const name of extensionLinks) expect(menu.queryByRole("menuitem", { name })).toBeNull()
})

it("手机下滑后按下加号不会提前展开导航，点击当前页才展开", () => {
  viewport(390)
  const quick = mount("/", <Navigation dark={false} />)
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  vi.stubGlobal("scrollY", 120)
  fireEvent.scroll(window)
  const add = nav.getByRole("button", { name: "记一笔" })
  expect(nav.getAllByRole("button")).toHaveLength(2)
  fireEvent.pointerDown(add, { pointerType: "touch" })
  fireEvent.focusIn(add)
  expect(nav.queryByRole("link", { name: "明细" })).toBeNull()
  fireEvent.click(add)
  expect(quick).toHaveBeenCalledTimes(1)
  fireEvent.click(nav.getByRole("button", { name: "首页" }))
  expect(nav.getByRole("link", { name: "明细" })).toBeTruthy()
})

it("侧栏主导航只展示常用页面和设置外观", () => {
  mount("/", <Navigation dark={false} />, true)
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(nav.getAllByRole("link")).toHaveLength(6)
  for (const name of [...primaryLinks, "设置外观"]) expect(nav.getByRole("link", { name })).toBeTruthy()
  for (const name of extensionLinks) expect(nav.queryByRole("link", { name })).toBeNull()
})

it("命令搜索可以直接跳转 S3 备份，不抢占为金额快记", async () => {
  for (const key of ["accounts", "categories?type=expense", "categories?type=income"]) client.setQueryData([key], { items: [] })
  mount("/settings?tab=data", <CommandPalette open onOpenChange={vi.fn()} onQuickAdd={vi.fn()} dark={false} />)
  const input = screen.getByRole("combobox")
  expect(screen.queryByText("功能中心")).toBeNull()
  expect(screen.queryByText("物品药箱")).toBeNull()
  fireEvent.change(input, { target: { value: "物品" } })
  expect(await screen.findByRole("option", { name: "物品药箱" })).toBeTruthy()
  fireEvent.change(input, { target: { value: "功能中心" } })
  expect(await screen.findByRole("option", { name: "功能中心" })).toBeTruthy()
  fireEvent.change(input, { target: { value: "s3" } })
  expect(screen.queryByText(/AI 识别记账/)).toBeNull()
  fireEvent.click(await screen.findByRole("option", { name: "远程备份" }))
  await screen.findByText("已打开 remote")
  expect(screen.getByRole("link", { name: "返回设置" }).getAttribute("href")).toBe("/settings?tab=data")
})
