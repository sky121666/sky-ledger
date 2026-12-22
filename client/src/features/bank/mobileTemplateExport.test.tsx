// @vitest-environment jsdom
import { data, fetcher, plugin } from "@/test/mobileExport"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { BankImport } from "./BankImport"

it("银行模板通过原生导出 CSV 和 XLSX，保留扩展名和媒体类型", async () => {
  render(<BankImport accounts={[]} initial={0} onPlan={vi.fn()} />)
  plugin.saveFile.mockResolvedValue({ status: "saved" })
  const csv = "日期,金额"
  const xlsx = new Uint8Array([0x50, 0x4b, 0, 255])
  fetcher.mockResolvedValueOnce(data(csv)).mockResolvedValueOnce(data(xlsx))
  fireEvent.click(screen.getByText("银行卡 CSV"))
  await waitFor(() => expect(plugin.saveFile).toHaveBeenCalledWith({
    name: "银行卡收支模板.csv", mimeType: "text/csv", base64: Buffer.from(csv).toString("base64"),
  }))
  fireEvent.click(screen.getByText("信用卡 XLSX"))
  await waitFor(() => expect(plugin.saveFile).toHaveBeenCalledWith({
    name: "信用卡模板.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    base64: Buffer.from(xlsx).toString("base64"),
  }))
})
