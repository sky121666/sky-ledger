// @vitest-environment jsdom
import { mount, viewport } from "@/test/toolPage"
import { expect, it, vi } from "vitest"
import { fireEvent, screen, within } from "@testing-library/react"
import { CommandPalette } from "@/components/bento/CommandPalette"
import { client } from "@/core"
import { Navigation } from "@/Navigation"

it.each([390, 1024])("宽度 %i 的更多菜单保留旧入口、记一笔和功能中心", async (width) => {
  viewport(width)
  const quick = mount("/", <Navigation dark={false} />)
  const nav = within(screen.getByRole("navigation", { name: "主导航" }))
  expect(nav.getByRole("link", { name: "明细" })).toBeTruthy()
  if (width < 768) {
    fireEvent.click(nav.getByRole("button", { name: "记一笔" }))
    expect(quick).toHaveBeenCalledTimes(1)
  }
  fireEvent.keyDown(nav.getByRole("button", { name: "更多" }), { key: "Enter" })
  expect(await screen.findByRole("menuitem", { name: "负债借贷" })).toBeTruthy()
  expect(!!screen.queryByRole("menuitem", { name: "统计" })).toBe(width < 768)
  fireEvent.click(screen.getByRole("menuitem", { name: "功能中心" }))
  expect(screen.getByRole("heading", { name: "功能中心" })).toBeTruthy()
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

it("侧栏可以跳转功能中心", () => {
  mount("/", <Navigation dark={false} />, true)
  expect(screen.getByRole("link", { name: "功能中心" }).getAttribute("href")).toBe("/tools")
})

it("命令搜索可以直接跳转 S3 备份，不抢占为金额快记", async () => {
  for (const key of ["accounts", "categories?type=expense", "categories?type=income"]) client.setQueryData([key], { items: [] })
  mount("/settings?tab=data", <CommandPalette open onOpenChange={vi.fn()} onQuickAdd={vi.fn()} dark={false} />)
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "s3" } })
  expect(screen.queryByText(/AI 识别记账/)).toBeNull()
  fireEvent.click(await screen.findByRole("option", { name: "远程备份" }))
  await screen.findByText("已打开 remote")
  expect(screen.getByRole("link", { name: "返回设置" }).getAttribute("href")).toBe("/settings?tab=data")
})
