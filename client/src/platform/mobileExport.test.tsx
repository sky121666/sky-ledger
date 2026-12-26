// @vitest-environment jsdom
import { useState } from "react"
import { button, plugin } from "@/test/mobileExport"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { expect, it, vi } from "vitest"
import { mobile } from "./bridge"
import * as native from "./ledgerNative"

function MobilePrintHarness({ year }: { year: string }) {
  const [printing, setPrinting] = useState(false)
  const [failed, setFailed] = useState(false)
  async function print() {
    if (printing) return
    setFailed(false)
    try {
      if (!mobile) return window.print()
      setPrinting(true)
      const result = await native.ledgerPlugin.printPage({ name: `sky-ledger-${year}` })
      if (result?.status !== "presented" && result?.status !== "cancelled") setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setPrinting(false)
    }
  }
  return (
    <div>
      <p>{mobile && !native.android ? "在打印预览中点分享，可将 PDF 存储到“文件”。" : "请选择“另存为 PDF”和 A4 纸张。"}</p>
      <button type="button" disabled={printing} onClick={print}>导出 PDF</button>
      {failed && <p role="alert">无法打开打印</p>}
    </div>
  )
}

it.each(["Android", "iOS"])("%s 调系统打印，关闭或展示不声称已保存，无回执时显示错误", async (os) => {
  vi.spyOn(native, "android", "get").mockReturnValue(os === "Android")
  vi.stubGlobal("print", vi.fn())
  plugin.printPage.mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({ status: "presented" }).mockResolvedValueOnce({})
  render(<MobilePrintHarness year="2026" />)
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
