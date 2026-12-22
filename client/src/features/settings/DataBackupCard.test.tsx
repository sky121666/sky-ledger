// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { TipProvider } from "@/components/ui"
import { client } from "@/core"
import { SetupWizard } from "@/features/identity"
import { DataBackupCard } from "./DataBackupCard"

afterEach(() => {
  cleanup()
  client.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

it.each(["初始化", "设置"])("%s 中浏览并退出独立示例，真实数据和初始化草稿保持原样", (source) => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const accounts = { items: [{ id: 1, name: "已有账户", balance_cents: 10000 }] }
  client.setQueryData(["accounts"], accounts)
  const finish = vi.fn()
  const step = vi.fn()
  render(
    <TipProvider>
      {source === "初始化"
        ? <SetupWizard step="starter" onFinish={finish} onStepChange={step} />
        : <DataBackupCard />}
    </TipProvider>,
  )
  if (source === "初始化") {
    fireEvent.change(screen.getByLabelText("账户名称"), { target: { value: "真实卡" } })
  }
  const open = screen.getByRole("button", { name: source === "初始化" ? "示例账本" : "浏览示例" })
  fireEvent.click(open)
  const dialog = within(screen.getByRole("dialog", { name: "示例账本" }))
  expect(dialog.getByText("本地只读")).toBeTruthy()
  expect(dialog.queryByText("已有账户")).toBeNull()
  expect(dialog.getByText("手冲咖啡")).toBeTruthy()
  const month = dialog.getByText(/年 \d+ 月/).textContent
  fireEvent.click(dialog.getByRole("button", { name: "上个月" }))
  expect(dialog.getByText(/年 \d+ 月/).textContent).not.toBe(month)
  const balances = dialog.getByRole("button", { name: "账户余额" })
  fireEvent.click(balances)
  expect(balances.getAttribute("aria-pressed")).toBe("true")
  expect(dialog.getByText("月末合计")).toBeTruthy()
  fireEvent.click(dialog.getByRole("button", { name: "月度预算" }))
  expect(dialog.getByRole("progressbar", { name: "预算使用情况" })).toBeTruthy()
  fireEvent.click(dialog.getByRole("button", { name: "退出示例账本" }))
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(open.isConnected).toBe(true)
  if (source === "初始化") expect(screen.getByDisplayValue("真实卡")).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  expect(client.getQueryData(["accounts"])).toEqual(accounts)
  expect(sessionStorage.length).toBe(0)
  expect(finish).not.toHaveBeenCalled()
  expect(step).not.toHaveBeenCalled()
})
