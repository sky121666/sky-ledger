// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { Category } from "@/types/api"
import { CategoryIconGrid } from "./QuickEntryPickers"

const makeCategories = (count: number): Category[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: `分类${i + 1}`,
    type: "expense",
    icon: "tag",
    sort_order: i,
    is_default: true,
  }))

afterEach(cleanup)

it("分类超过 8 项时默认折叠为 8 项，并将展开按钮放在分类组外", () => {
  const onSelect = vi.fn()
  render(<CategoryIconGrid categories={makeCategories(18)} selectedId={1} onSelect={onSelect} />)
  const group = screen.getByRole("group", { name: "分类" })
  expect(within(group).getAllByRole("button")).toHaveLength(8)
  expect(within(group).getByRole("button", { name: "分类1" }).getAttribute("aria-pressed")).toBe("true")
  const toggle = screen.getByRole("button", { name: "更多 (+10)" })
  expect(group.contains(toggle)).toBe(false)
  fireEvent.click(toggle)
  expect(within(group).getAllByRole("button")).toHaveLength(18)
  expect(screen.getByRole("button", { name: "收起" }).getAttribute("aria-expanded")).toBe("true")
  fireEvent.click(screen.getByRole("button", { name: "收起" }))
  expect(within(group).getAllByRole("button")).toHaveLength(8)
})

it("选中第 8 项之后的分类时默认提升到第 8 位，避免编辑态隐藏已选分类", () => {
  render(<CategoryIconGrid categories={makeCategories(18)} selectedId={14} onSelect={vi.fn()} />)
  const buttons = within(screen.getByRole("group", { name: "分类" })).getAllByRole("button")
  expect(buttons).toHaveLength(8)
  expect(buttons[7].textContent).toBe("分类14")
  expect(buttons[7].getAttribute("aria-pressed")).toBe("true")
})

it("分类不超过 8 项时不显示展开按钮", () => {
  render(<CategoryIconGrid categories={makeCategories(8)} selectedId={1} onSelect={vi.fn()} />)
  expect(within(screen.getByRole("group", { name: "分类" })).getAllByRole("button")).toHaveLength(8)
  expect(screen.queryByRole("button", { name: /更多/ })).toBeNull()
})
