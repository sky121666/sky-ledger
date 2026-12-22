// @vitest-environment jsdom
import { button, click, data, fetcher, plugin } from "@/test/mobileExport"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { expect, it, vi } from "vitest"
import { CsvModal } from "./CsvModal"

it("流水按日期获取，分享和取消都不会报已保存，插件异常可重试", async () => {
  const notice = vi.spyOn(toast, "message")
  const csv = "\ufeff日期,备注\n2026-02-14,早餐"
  fetcher.mockImplementation(() => data(csv, "text/csv"))
  plugin.saveFile.mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({ status: "shared" }).mockRejectedValueOnce(Error("保存失败"))
  render(<CsvModal accounts={[]} start="2026-02-01" end="" month="2026-01" close={vi.fn()} />)
  const send = button(/导出 sky-ledger.csv/)
  fireEvent.click(send)
  await waitFor(() => expect(send.disabled).toBe(false))
  expect(plugin.saveFile).toHaveBeenCalledWith({
    name: "sky-ledger.csv", mimeType: "text/csv", base64: Buffer.from(csv).toString("base64"),
  })
  expect(fetcher.mock.calls[0][0]).toBe("/api/v1/transactions/export/csv?start=2026-02-01")
  expect(notice).toHaveBeenCalledWith("已取消导出")
  expect(toast.success).not.toHaveBeenCalled()
  fireEvent.click(send)
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("已分享")))
  fireEvent.click(send)
  await screen.findByText(/导出.*失败/)
  expect(send.disabled).toBe(false)
  expect(toast.success).toHaveBeenCalledTimes(1)
  expect(click).not.toHaveBeenCalled()
})
