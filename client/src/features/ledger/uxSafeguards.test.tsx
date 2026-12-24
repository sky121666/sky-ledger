// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { client, evalMoneyCents, todayISO } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { enqueueAiReceipts } from "@/features/aiInbox"
import { AccountAdjustModal } from "@/features/accounts/AccountModals"
import { MemoryRouter } from "react-router-dom"
import { BudgetModal } from "@/features/budgets/BudgetModal"
import { WorkspaceQuickBar } from "@/features/workspace/WorkspaceQuickBar"
import { button, fetchMock, mount, transaction } from "@/test/quickEntry"
import { filtersFromParams } from "./api"
import { useLedgerAction } from "./useLedgerAction"
import { useQuickDraft } from "./useQuickDraft"
import { MobileExpressionControls } from "./MobileExpressionControls"
import { LedgerDayList } from "./LedgerDayList"
import { LedgerSummaryStrip } from "./LedgerSummaryStrip"

vi.mock("@/features/aiInbox", async (original) => ({
  ...await original<typeof import("@/features/aiInbox")>(), enqueueAiReceipts: vi.fn(),
}))

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}><ConfirmProvider>{children}</ConfirmProvider></QueryClientProvider>
}

it.each(["2024-02-29", "2025-02-29"])("单日快记校验真实日期 %s", (date) => {
  const params = new URLSearchParams({ action: "quick", start: date, end: date })
  const quick = vi.fn(), dated = vi.fn(), replace = vi.fn()
  renderHook(() => useLedgerAction(params, replace, quick, vi.fn(), dated))
  expect(replace.mock.calls[0][0].has("action")).toBe(false)
  if (date === "2024-02-29") {
    expect(dated).toHaveBeenCalledWith(date)
    expect(quick).not.toHaveBeenCalled()
  } else {
    expect(quick).toHaveBeenCalledOnce()
    expect(dated).not.toHaveBeenCalled()
  }
})

it("非法筛选不传给接口，保留未分类和零金额", () => {
  const params = new URLSearchParams("month=2026-13&start=2025-02-29&end=bad&type=x&account_id=-1&category_id=0&min_amount_cents=0&max_amount_cents=1.2")
  expect(filtersFromParams(params, "2026-01")).toMatchObject({
    month: "", start: "", end: "", type: "", account_id: "", category_id: "0", min_amount_cents: "0", max_amount_cents: "",
  })
})

it.each([true, false])("保存并继续按入口决定是否沿用修改后的日期，补记=%s", (dated) => {
  const { result } = renderHook(() => useQuickDraft(dated ? { occurred_on: "2020-05-01" } : {}), { wrapper })
  act(() => result.current.update({ occurredOn: "2020-05-02" }))
  act(() => result.current.startNext())
  expect(result.current.occurredOn).toBe(dated ? "2020-05-02" : todayISO())
})

it("切换交易类型再切回恢复编辑中的原分类", () => {
  const { result } = renderHook(() => useQuickDraft({ ...transaction, category_id: 4 }), { wrapper })
  act(() => result.current.changeType("income"))
  expect(result.current.categoryId).toBeNull()
  act(() => result.current.changeType("expense"))
  expect(result.current.categoryId).toBe(4)
})

it("桌面添加标签后仍能收起选项", () => {
  mount({})
  fireEvent.click(button("标签与统计选项"))
  fireEvent.click(button("#报销"))
  expect(button("#报销").getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(button("收起标签与统计"))
  expect(button("标签与统计选项").getAttribute("aria-expanded")).toBe("false")
})

it("金额支持货币符号与千分位，拒绝断开的数字和缺失操作数", () => {
  for (const raw of ["12 34", "1.2 3", "1,23.00"]) expect(() => evalMoneyCents(raw)).toThrow("金额格式无效")
  expect(evalMoneyCents("¥1,234.56")).toBe(123456)
  expect(evalMoneyCents(" ￥1,234.56 + 0.44 ")).toBe(123500)
  for (const raw of ["28+", "10-"]) expect(() => evalMoneyCents(raw)).toThrow("请补充加减号后的金额")
})

it("算式失败时保留输入并提示，输入变化后清除", () => {
  const change = vi.fn()
  const view = render(<MobileExpressionControls value="28+" onChange={change} />)
  fireEvent.click(button("输入算式"))
  fireEvent.click(button("计算结果"))
  expect(change).not.toHaveBeenCalled()
  expect(screen.getByRole("alert").textContent).toBe("请补充加减号后的金额")
  view.rerender(<MobileExpressionControls value="28+1" onChange={change} />)
  expect(screen.queryByRole("alert")).toBeNull()
})

const categories = ["餐饮", "交通"].map((name, i) => ({
  name, id: i + 1, type: "expense" as const, icon: "", is_default: false, sort_order: i,
}))
function budget(ids: number[], month = "2024-03") {
  return <BudgetModal target={{ kind: "category", sourceMonth: "2024-03" }} month={month}
    categories={categories} existingCategoryIds={ids} onClose={vi.fn()} />
}

it("新增分类预算仅列出尚未设置的分类，全部设置后禁止保存", () => {
  const view = render(budget([1]), { wrapper })
  expect(screen.getByRole("combobox").textContent).toBe("交通")
  expect([...document.querySelectorAll("select option")].map((opt) => opt.textContent)).toEqual(["交通"])
  view.rerender(budget([1, 2]))
  expect(screen.getByText("所有支出分类已设置预算，可直接点击对应卡片编辑")).toBeTruthy()
  expect(button("保存").hasAttribute("disabled")).toBe(true)
})

it("跨月后通过表单回车也不能保存旧预算", () => {
  render(budget([], "2024-04"), { wrapper })
  fireEvent.submit(screen.getByPlaceholderText("0.00").closest("form")!)
  expect(fetchMock).not.toHaveBeenCalled()
})

it("弹窗和其他输入框粘贴图片不送 AI，快记栏仍可接收", () => {
  const view = render(<><WorkspaceQuickBar /><div role="dialog" /><textarea /></>, { wrapper })
  const clipboardData = { files: [new File(["x"], "test.png", { type: "image/png" })] }
  fireEvent.paste(document.body, { clipboardData })
  view.rerender(<><WorkspaceQuickBar /><textarea /></>)
  fireEvent.paste(screen.getByRole("textbox", { name: "" }), { clipboardData })
  expect(enqueueAiReceipts).not.toHaveBeenCalled()
  fireEvent.paste(screen.getByLabelText("快速记账输入"), { clipboardData })
  expect(enqueueAiReceipts).toHaveBeenCalledOnce()
})

it("明细加载失败提供重试，汇总不显示零金额", () => {
  const retry = vi.fn()
  render(<>
    <LedgerDayList isError onRetry={retry} isLoading={false} isFetching={false} filters={filtersFromParams(new URLSearchParams(), "")}
      updateFilters={vi.fn()} resetFilters={vi.fn()} selectedIds={[]} selectionMode={false} onToggle={vi.fn()} onEdit={vi.fn()} />
    <LedgerSummaryStrip isError selectedCount={0} onBatchEdit={vi.fn()} onBatchDelete={vi.fn()} onClearSelection={vi.fn()} />
  </>)
  expect(screen.getByText("交易明细加载失败")).toBeTruthy()
  expect(screen.getAllByText("—")).toHaveLength(3)
  fireEvent.click(button("重试"))
  expect(retry).toHaveBeenCalledOnce()
})

it("切回转账时保留非默认的转入账户", () => {
  client.setQueryData(["accounts"], { items: [{ id: 1 }, { id: 2 }, { id: 3 }] })
  const { result } = renderHook(() => useQuickDraft({ ...transaction, type: "transfer", to_account_id: 3 }), { wrapper })
  act(() => result.current.changeType("expense"))
  act(() => result.current.changeType("transfer"))
  expect(result.current.toAccountId).toBe(3)
})

it("占位明细不响应行操作或批量按钮", () => {
  const action = vi.fn()
  render(<MemoryRouter>
    <LedgerDayList disabled items={[transaction]} isLoading={false} isFetching filters={filtersFromParams(new URLSearchParams(), "")}
      updateFilters={vi.fn()} resetFilters={vi.fn()} selectedIds={[42]} selectionMode onToggle={action} onEdit={action} />
    <LedgerSummaryStrip disabled selectedCount={1} onBatchEdit={action} onBatchDelete={action} onClearSelection={vi.fn()} />
  </MemoryRouter>, { wrapper })
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.keyDown(screen.getByRole("button", { name: /^编辑 / }), { key: "Enter" })
  fireEvent.click(button("批量编辑"))
  fireEvent.click(button("删除所选"))
  expect(action).not.toHaveBeenCalled()
})

it("校准提交时禁止关闭，卸载后成功回调不会关闭新表单", async () => {
  let finish!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => { finish = resolve })
  fetchMock.mockReturnValueOnce(pending)
  const close = vi.fn()
  const view = render(<AccountAdjustModal onClose={close} account={{
    id: 1, name: "现金", type: "cash", icon: "", balance_cents: 500, initial_balance_cents: 0,
    credit_limit_cents: 0, note: "", is_archived: false, sort_order: 0,
  }} />, { wrapper })
  fireEvent.click(button("确认校准"))
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(button("取消").hasAttribute("disabled")).toBe(true)
  fireEvent.click(button("关闭"))
  expect(close).not.toHaveBeenCalled()
  view.unmount()
  await act(async () => { finish(Response.json({ ok: true })) })
  expect(close).not.toHaveBeenCalled()
})
