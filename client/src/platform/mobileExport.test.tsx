// @vitest-environment jsdom
import { button, fetcher, plugin } from "@/test/mobileExport"
import { QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { toast } from "sonner"
import { expect, it, vi } from "vitest"
import { client } from "@/core"
import { Tool as YearlyPage } from "@/features/yearly"
import * as native from "./ledgerNative"

it.each(["Android", "iOS"])("%s 年报调系统打印，关闭或展示不声称已保存，无回执时显示错误", async (os) => {
  vi.spyOn(native, "android", "get").mockReturnValue(os === "Android")
  const zero = { income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 }
  const ranks = { total_cents: 0, items: [] }
  fetcher.mockResolvedValueOnce(Response.json({
    current: { ...zero, year: "2026" }, previous: { ...zero, year: "2025" },
    months: Array.from({ length: 12 }, (_, i) => ({ ...zero, label: "2026-" + String(i + 1).padStart(2, "0") })),
    expense_categories: ranks, income_categories: ranks,
  }))
  vi.stubGlobal("print", vi.fn())
  plugin.printPage.mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({ status: "presented" }).mockResolvedValueOnce({})
  render(<MemoryRouter initialEntries={["/?year=2026"]}><QueryClientProvider client={client}><YearlyPage /></QueryClientProvider></MemoryRouter>)
  await screen.findByTestId("yearly-report")
  screen.getByText(os === "Android" ? /另存为 PDF/ : /存储到“文件”/)
  const send = button("导出 PDF")
  for (let i = 1; i <= 2; i++) {
    fireEvent.click(send)
    await waitFor(() => expect(send.disabled).toBe(false))
    expect(plugin.printPage).toHaveBeenCalledTimes(i)
    expect(plugin.printPage).toHaveBeenCalledWith({ name: expect.stringContaining("2026") })
    expect(screen.queryByRole("alert")).toBeNull()
  }
  fireEvent.click(send)
  await screen.findByRole("alert")
  expect(window.print).not.toHaveBeenCalled()
  expect(toast.success).not.toHaveBeenCalled()
})
