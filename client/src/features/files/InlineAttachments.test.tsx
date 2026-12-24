// @vitest-environment jsdom
import { useState } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { buildScope, getSnapshot } from "@/platform/offlineStore"
import type { Transaction } from "@/types/api"
import { InlineAttachments, uploadTransactionFiles, type FileInfo } from "./index"

const stamp = "2026-03-01T10:00:00Z"
const nextStamp = "2026-03-01T10:00:01Z"
const thirdStamp = "2026-03-01T10:00:02Z"
const entry: Transaction = {
  id: 8, type: "expense", amount_cents: 500, account_id: 1, account_name: "零钱",
  to_account_id: null, to_account_name: "", category_id: 1, category_name: "餐饮", category_icon: "tag",
  tags: [], occurred_on: "2026-03-01", remark: "午餐", file_count: 0, created_at: stamp, updated_at: stamp,
}
const pic: FileInfo = { id: 42, size_bytes: 3, mime_type: "image/png", created_at: stamp }
const pdf: FileInfo = { ...pic, id: 45, mime_type: "application/pdf" }
const listPath = "/api/v1/transactions/8/files"
function list(items: FileInfo[], updated = stamp) {
  return {
    items, transaction: { ...entry, file_count: items.length, updated_at: updated },
    used_bytes: items.length * 3, used_count: items.length, max_total_bytes: 48 << 20,
    max_total_count: 1000, max_file_bytes: 8 << 20, max_per_transaction: 8,
  }
}
const createURL = vi.fn(() => "blob:local")
const revokeURL = vi.fn()

beforeEach(() => {
  setActiveSyncUser(1)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createURL
    static revokeObjectURL = revokeURL
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const button = (name: string) => screen.getByRole("button", { name })
const choose = (input: string, files: File | File[]) =>
  fireEvent.change(screen.getByLabelText(input), { target: { files: Array.isArray(files) ? files : [files] } })

it("新建模式支持拍照与上传校验、移除暂存，并释放预览 URL", async () => {
  function CreateHarness() {
    const [files, setFiles] = useState<File[]>([])
    return <InlineAttachments mode="create" files={files} onFilesChange={setFiles} />
  }
  const { unmount } = render(<CreateHarness />)
  expect(screen.getByLabelText("拍摄票据").getAttribute("capture")).toBe("environment")
  expect(screen.getByLabelText("拍摄票据").getAttribute("accept")).toBe("image/*")
  choose("上传附件", [
    new File(["<svg>"], "bad.svg", { type: "image/svg+xml" }),
    new File([], "empty.png", { type: "image/png" }),
    new File([new Uint8Array((8 << 20) + 1)], "huge.png", { type: "image/png" }),
  ])
  expect(screen.getByRole("alert")).toBeTruthy()
  expect(screen.queryByText("bad.svg")).toBeNull()
  const ok = new File(["abc"], "小票.png", { type: "image/png" })
  choose("拍摄票据", ok)
  expect(await screen.findByText("小票.png")).toBeTruthy()
  expect(screen.getByText("保存交易后自动上传原件")).toBeTruthy()
  expect(createURL).toHaveBeenCalledWith(ok)
  choose("上传附件", Array.from({ length: 8 }, (_, i) => new File(["a"], `p-${i}.png`, { type: "image/png" })))
  expect(screen.getByText("附件 · 8/8")).toBeTruthy()
  expect(screen.getByRole("alert").textContent).toContain("最多 8 个附件")
  fireEvent.click(button("移除 小票.png"))
  expect(screen.queryByText("小票.png")).toBeNull()
  unmount()
  expect(revokeURL).toHaveBeenCalledWith("blob:local")
})

it("uploadTransactionFiles 按序串联 If-Unmodified-Since 版本上传多件原件", async () => {
  const calls = vi.fn(async (_path: string, init: RequestInit) => {
    const idx = calls.mock.calls.length
    return Response.json(idx === 1 ? list([pic], nextStamp) : list([pic, pdf], thirdStamp))
  })
  vi.stubGlobal("fetch", calls)
  const res = await uploadTransactionFiles(entry, [
    new File(["abc"], "a.png", { type: "image/png" }),
    new File(["pdf"], "b.pdf"),
  ])
  expect(res.uploaded).toBe(2)
  expect(res.failed).toEqual([])
  expect(res.transaction.updated_at).toBe(thirdStamp)
  expect(res.transaction.file_count).toBe(2)
  expect(new Headers(calls.mock.calls[0][1].headers).get("If-Unmodified-Since")).toBe(stamp)
  expect(new Headers(calls.mock.calls[1][1].headers).get("If-Unmodified-Since")).toBe(nextStamp)
  expect(new Headers(calls.mock.calls[1][1].headers).get("Content-Type")).toBe("application/pdf")
})

it("编辑模式按需加载，直接上传原始 Blob、预览缩放旋转、下载与确认删除，并回调版本", async () => {
  let state = list([])
  const onChange = vi.fn()
  const calls = vi.fn(async (path: string, init: RequestInit) => {
    if (path === listPath && init.method === "POST") state = list([pic], nextStamp)
    if (path === listPath + "/42") {
      if (init.method === "DELETE") state = list([], thirdStamp)
      else return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "application/octet-stream" } })
    }
    return Response.json(state)
  })
  vi.stubGlobal("fetch", calls)
  const view = render(<MemoryRouter><QueryClientProvider client={client}><ConfirmProvider>
    <InlineAttachments mode="edit" transaction={entry} enabled={false} onTransactionChange={onChange} />
  </ConfirmProvider></QueryClientProvider></MemoryRouter>)
  expect(calls).not.toHaveBeenCalled()
  view.rerender(<MemoryRouter><QueryClientProvider client={client}><ConfirmProvider>
    <InlineAttachments mode="edit" transaction={entry} enabled onTransactionChange={onChange} />
  </ConfirmProvider></QueryClientProvider></MemoryRouter>)
  await screen.findByText("还没有附件")
  const file = new File(["abc"], "私人凭证.png", { type: "image/png" })
  choose("拍摄票据", file)
  await screen.findByText("receipt-42.png")
  const [path, req] = calls.mock.calls.find(([, init]) => init.method === "POST")!
  expect(path).toBe(listPath)
  expect(req.body).toBe(file)
  expect(req.cache).toBe("no-store")
  expect(new Headers(req.headers).get("If-Unmodified-Since")).toBe(stamp)
  expect(await getSnapshot(buildScope("", 1), "transactions/8/files")).toBeUndefined()
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ updated_at: nextStamp, file_count: 1 }))
  fireEvent.click(button("预览 receipt-42.png"))
  const image = await screen.findByAltText("票据原图")
  fireEvent.click(button("放大票据"))
  expect(image.style.transform).toBe("scale(1.25) rotate(0deg)")
  fireEvent.click(button("旋转"))
  expect(image.style.transform).toBe("scale(1.25) rotate(90deg)")
  fireEvent.click(button("关闭"))
  await waitFor(() => expect(revokeURL).toHaveBeenCalledWith("blob:local"))
  fireEvent.click(button("删除 receipt-42.png"))
  fireEvent.click(await screen.findByRole("button", { name: "删除附件" }))
  await screen.findByText("还没有附件")
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ updated_at: thirdStamp, file_count: 0 }))
})

it("编辑模式遇 409 冲突刷新不重传，PDF 仅受控下载", async () => {
  let name = ""
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download })
  let stale = false
  const calls = vi.fn(async (path: string, init: RequestInit) => {
    if (path === listPath + "/45") return new Response(new Uint8Array(3), { headers: { "Content-Type": "application/octet-stream" } })
    if (init.method === "POST") {
      stale = true
      return Response.json({ error: { message: "该交易已被其他设备修改" } }, { status: 409 })
    }
    return Response.json(stale ? list([pdf], nextStamp) : list([]))
  })
  vi.stubGlobal("fetch", calls)
  render(<MemoryRouter><QueryClientProvider client={client}><ConfirmProvider>
    <InlineAttachments mode="edit" transaction={entry} enabled onTransactionChange={vi.fn()} />
  </ConfirmProvider></QueryClientProvider></MemoryRouter>)
  await screen.findByText("还没有附件")
  choose("上传附件", new File(["pdf"], "../../private.pdf"))
  await screen.findByText("该交易已被其他设备修改")
  await screen.findByText("receipt-45.pdf")
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "POST", "GET"])
  fireEvent.click(button("下载 receipt-45.pdf"))
  await waitFor(() => expect(name).toBe("receipt-45.pdf"))
})
