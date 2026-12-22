// @vitest-environment jsdom
import { button, click, data, plugin } from "@/test/mobileExport"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { FilePreview } from "./FileRows"
import { saveFile, type FileInfo } from "./api"

it("附件列表和图片预览都导出原字节，只用受控文件名，失败可重试", async () => {
  const item: FileInfo = { id: 8, size_bytes: 3, mime_type: "image/png", created_at: "" }
  const body = await data(new Uint8Array([0, 1, 255]), "application/octet-stream").blob()
  plugin.saveFile.mockResolvedValueOnce({ status: "shared" }).mockRejectedValueOnce(Error("保存失败"))
  await saveFile(body, { ...item, mime_type: "application/pdf" })
  expect(plugin.saveFile).toHaveBeenCalledWith({ name: "receipt-8.pdf", mimeType: "application/pdf", base64: "AAH/" })
  render(<FilePreview body={body} item={item} close={vi.fn()} />)
  fireEvent.click(button("下载原件"))
  await screen.findByRole("alert")
  expect(plugin.saveFile).toHaveBeenLastCalledWith({ name: "receipt-8.png", mimeType: "image/png", base64: "AAH/" })
  expect(button("下载原件").disabled).toBe(false)
  expect(click).not.toHaveBeenCalled()
})
