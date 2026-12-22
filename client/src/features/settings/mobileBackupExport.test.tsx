// @vitest-environment jsdom
import { backup, button, click, data, fetcher, plugin } from "@/test/mobileExport"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { expect, it } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { DataBackupCard } from "./DataBackupCard"

it("备份原字节交给系统，收到保存回执前禁用按钮且不提示成功", async () => {
  fetcher.mockResolvedValueOnce(data(backup))
  let finish!: (result: { status: string }) => void
  plugin.saveFile.mockReturnValueOnce(new Promise((done) => { finish = done }))
  render(<ConfirmProvider><DataBackupCard /></ConfirmProvider>)
  const send = button("导出备份")
  fireEvent.click(send)
  await waitFor(() => expect(plugin.saveFile).toHaveBeenCalledWith({
    name: "sky-ledger.json", mimeType: "application/json", base64: Buffer.from(backup).toString("base64"),
  }))
  expect(fetcher.mock.calls[0][1].headers.get("X-Expected-User")).toBe("8")
  expect(send.disabled).toBe(true)
  expect(toast.success).not.toHaveBeenCalled()
  finish({ status: "saved" })
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("已保存")))
  expect(send.disabled).toBe(false)
  expect(click).not.toHaveBeenCalled()
})

it("旧版本没有导出插件时提示升级或浏览器导出，不回退到 WebView 的静默下载", async () => {
  fetcher.mockResolvedValueOnce(data(backup))
  plugin.saveFile.mockRejectedValueOnce(Object.assign(Error("not implemented"), { code: "UNIMPLEMENTED" }))
  render(<ConfirmProvider><DataBackupCard /></ConfirmProvider>)
  fireEvent.click(button("导出备份"))
  expect((await screen.findByRole("alert")).textContent).toContain("请升级应用或通过浏览器导出")
  expect(click).not.toHaveBeenCalled()
  expect(toast.success).not.toHaveBeenCalled()
})
