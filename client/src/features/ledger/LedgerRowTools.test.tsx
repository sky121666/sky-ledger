// @vitest-environment jsdom
import { mount, transaction } from "@/test/toolPage"
import { expect, it, vi } from "vitest"
import { fireEvent, screen } from "@testing-library/react"
import { LedgerRow } from "./LedgerRow"

it("已保存交易的菜单按类型提供二级操作，键盘进入不会误触原行编辑，返回保留原筛选", async () => {
  const edit = vi.fn()
  mount("/ledger?tag=travel", <LedgerRow item={transaction} checked={false} onToggle={vi.fn()} onEdit={edit} />)
  fireEvent.keyDown(screen.getByRole("button", { name: "交易操作 编号 8" }), { key: "Enter" })
  expect((await screen.findAllByRole("menuitem")).map((e) => e.getAttribute("href"))).toEqual([
    "/tools/files?tx=8", "/tools/splits?tx=8", "/tools/sharing?tx=8", "/tools/history?tx=8",
  ])
  fireEvent.click(screen.getByRole("menuitem", { name: "报销与 AA 分摊" }))
  await screen.findByText("已打开 sharing")
  expect(edit).not.toHaveBeenCalled()
  expect(screen.getByTestId("path").textContent).toBe("/tools/sharing?tx=8")
  fireEvent.click(screen.getByRole("link", { name: "返回明细" }))
  expect(screen.getByTestId("path").textContent).toBe("/ledger?tag=travel")
})
