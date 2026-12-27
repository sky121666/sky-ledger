// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { client } from "@/core"
import { CatalogWorkbench } from "./CatalogWorkbench"

vi.mock("./CatalogIconManager", () => ({
  CatalogIconManager: ({ mode }: { mode?: string }) => <div data-testid="catalog-mgr" className="col-span-12">{mode}</div>,
}))

vi.mock("@/features/rules", () => ({
  RulesPage: ({ embedded }: { embedded?: boolean }) => <div data-testid="rules-mgr">{embedded ? "embedded" : "full"}</div>,
}))

afterEach(() => {
  cleanup()
  client.clear()
})

it("CatalogWorkbench 三个标签页保持等宽 flex 容器且导航条不换行", () => {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/tools/catalog"]}>
        <CatalogWorkbench />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const heading = screen.getByRole("heading", { name: "分类与归类" })
  const outer = heading.closest("header")?.parentElement as HTMLElement
  expect(outer.className).toContain("flex")
  expect(outer.className).toContain("w-full")
  expect(outer.className).not.toContain("grid")

  const rulesBtn = screen.getByRole("button", { name: "自动归类规则" })
  const seg = rulesBtn.parentElement as HTMLElement
  expect(seg.className).toContain("flex-nowrap")
  expect(seg.className).toContain("whitespace-nowrap")

  expect(screen.getByTestId("catalog-mgr").textContent).toBe("categories")
  fireEvent.click(screen.getByRole("button", { name: "标签" }))
  expect(screen.getByTestId("catalog-mgr").textContent).toBe("tags")
  expect(outer.className).toContain("w-full")
  fireEvent.click(rulesBtn)
  expect(screen.getByTestId("rules-mgr").textContent).toBe("embedded")
  expect(outer.className).toContain("w-full")
})
