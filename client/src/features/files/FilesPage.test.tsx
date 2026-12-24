// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { buildScope, getSnapshot } from "@/platform/offlineStore"
import { Tool } from "./index"
import type { FileInfo } from "./api"

const stamp = "2026-03-01T10:00:00Z"
const nextStamp = "2026-03-01T10:00:01Z"
const entry = { id: 8, type: "expense", occurred_on: "2026-03-01", amount_cents: 500, account_name: "零钱", remark: "午餐", updated_at: stamp }
const pic: FileInfo = { id: 42, size_bytes: 3, mime_type: "image/png", created_at: stamp }
const pdf: FileInfo = { ...pic, id: 45, mime_type: "application/pdf" }
const listPath = "/api/v1/transactions/8/files"
function list(items: FileInfo[], updated = stamp) {
  return {
    items, transaction: { ...entry, updated_at: updated },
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

function mount(fetcher: (path: string, init: RequestInit) => Response, url = "/tools/files?tx=8") {
  const calls = vi.fn(async (path: string, init: RequestInit) => fetcher(path, init))
  vi.stubGlobal("fetch", calls)
  render(<MemoryRouter initialEntries={[url]}>
    <QueryClientProvider client={client}><ConfirmProvider><Tool /></ConfirmProvider></QueryClientProvider>
  </MemoryRouter>)
  return calls
}
const button = (name: string) => screen.getByRole("button", { name })
const choose = (input: string, file: File) => fireEvent.change(screen.getByLabelText(input), { target: { files: [file] } })

it("无参查找交易，拍照后确认上传原始 Blob，按版本下载预览并确认删除，不存快照", async () => {
  let state = list([])
  const calls = mount((path, init) => {
    if (path.startsWith("/api/v1/transactions?")) return Response.json({ items: [entry], total: 1 })
    if (path === listPath && init.method === "POST") state = list([pic], nextStamp)
    if (path === listPath + "/42") {
      if (init.method === "DELETE") state = list([], "2026-03-01T10:00:02Z")
      else return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "application/octet-stream" } })
    }
    return Response.json(state)
  }, "/tools/files")
  fireEvent.click(await screen.findByText("午餐"))
  await screen.findByText("这笔交易还没有附件")
  screen.getByText(/每件最多 8 MiB/)
  expect(screen.getByLabelText("拍摄票据").getAttribute("capture")).toBe("environment")
  expect(screen.getByLabelText("拍摄票据").getAttribute("accept")).toBe("image/*")
  const file = new File(["abc"], "私人凭证.png", { type: "image/png" })
  choose("拍摄票据", file)
  screen.getByText("3 B")
  expect(calls.mock.calls.every(([, init]) => init.method === "GET")).toBe(true)
  fireEvent.click(button("上传原件"))
  await screen.findByText("receipt-42.png")
  const [path, req] = calls.mock.calls.find(([, init]) => init.method === "POST")!
  expect(path).toBe(listPath)
  expect(req.body).toBe(file)
  expect(req.cache).toBe("no-store")
  expect(new Headers(req.headers).get("If-Unmodified-Since")).toBe(stamp)
  expect(new Headers(req.headers).get("Content-Type")).toBe("image/png")
  expect(new Headers(req.headers).get("X-Book-ID")).toBe("main")
  expect(new Headers(req.headers).get("X-Expected-User")).toBe("1")
  expect(await getSnapshot(buildScope("", 1), "transactions/8/files")).toBeUndefined()
  expect(screen.queryByText("私人凭证.png")).toBeNull()
  fireEvent.click(button("预览 receipt-42.png"))
  const image = await screen.findByAltText("票据原图")
  fireEvent.click(button("放大票据"))
  expect(image.style.transform).toBe("scale(1.25) rotate(0deg)")
  fireEvent.click(button("旋转"))
  expect(image.style.transform).toBe("scale(1.25) rotate(90deg)")
  fireEvent.click(button("重置视图"))
  expect(image.style.transform).toBe("scale(1) rotate(0deg)")
  fireEvent.click(button("缩小票据"))
  expect(button("缩小票据").hasAttribute("disabled")).toBe(true)
  for (let i = 0; i < 7; i++) fireEvent.click(button("放大票据"))
  expect(image.style.transform).toBe("scale(2.5) rotate(0deg)")
  expect(button("放大票据").hasAttribute("disabled")).toBe(true)
  expect(screen.getByRole("link", { name: "查看关联明细" }).getAttribute("href")).toBe("/ledger?start=2026-03-01&end=2026-03-01")
  expect(createURL).toHaveBeenCalledWith(expect.objectContaining({ type: "image/png" }))
  fireEvent.click(button("关闭"))
  await waitFor(() => expect(revokeURL).toHaveBeenCalledWith("blob:local"))
  fireEvent.click(button("删除 receipt-42.png"))
  fireEvent.click(await screen.findByRole("button", { name: "取消" }))
  expect(calls.mock.calls.some(([, init]) => init.method === "DELETE")).toBe(false)
  await waitFor(() => expect(button("删除 receipt-42.png").hasAttribute("disabled")).toBe(false))
  fireEvent.click(button("删除 receipt-42.png"))
  fireEvent.click(await screen.findByRole("button", { name: "删除附件" }))
  await screen.findByText("这笔交易还没有附件")
  const [delPath, del] = calls.mock.calls.find(([, init]) => init.method === "DELETE")!
  expect(delPath).toBe(listPath + "/42")
  expect(new Headers(del.headers).get("If-Unmodified-Since")).toBe(nextStamp)
})

it("仅通过鉴权请求下载 PDF，不渲染 PDF 或使用原始文件名", async () => {
  let uploaded = false
  let name = ""
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
    name = this.download
    expect(this.href).toBe("blob:local")
  })
  const calls = mount((path, init) => {
    if (path === listPath + "/45") return new Response(new Uint8Array(3), { headers: { "Content-Type": "application/octet-stream" } })
    if (init.method === "POST") uploaded = true
    return Response.json(uploaded ? list([pdf], nextStamp) : list([]))
  })
  await screen.findByText("午餐")
  choose("选取图片或 PDF", new File(["pdf"], "../../private.pdf"))
  fireEvent.click(button("上传原件"))
  await screen.findByText("receipt-45.pdf")
  const post = calls.mock.calls.find(([, init]) => init.method === "POST")![1]
  expect(new Headers(post.headers).get("Content-Type")).toBe("application/pdf")
  expect(screen.queryByRole("button", { name: /预览/ })).toBeNull()
  fireEvent.click(button("下载 receipt-45.pdf"))
  await waitFor(() => expect(name).toBe("receipt-45.pdf"))
  expect(calls.mock.calls.at(-1)?.[0]).toBe(listPath + "/45")
  expect(createURL).toHaveBeenCalledWith(expect.objectContaining({ type: "application/octet-stream" }))
})

it("提前拒绝脚本、超限和空文件，版本冲突后重读交易且不自动重传", async () => {
  let stale = false
  const calls = mount((_, init) => {
    if (init.method === "POST") {
      stale = true
      return Response.json({ error: { message: "该交易已被其他设备修改" } }, { status: 409 })
    }
    return Response.json(stale ? list([pic], nextStamp) : list([]))
  })
  await screen.findByText("午餐")
  for (const bad of [
    new File(["<svg>"], "x.svg", { type: "image/svg+xml" }),
    new File([new Uint8Array((8 << 20) + 1)], "x.png", { type: "image/png" }),
    new File([], "x.png", { type: "image/png" }),
  ]) {
    choose("选取图片或 PDF", bad)
    screen.getByRole("alert")
    expect(button("上传原件").hasAttribute("disabled")).toBe(true)
  }
  expect(calls).toHaveBeenCalledTimes(1)
  choose("选取图片或 PDF", new File(["abc"], "x.png", { type: "image/png" }))
  fireEvent.click(button("上传原件"))
  await screen.findByText("该交易已被其他设备修改")
  await screen.findByText("receipt-42.png")
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "POST", "GET"])
})

it("无效 tx 不会发起附件写入，切换交易后不保留所选原件", async () => {
  const calls = mount((path) => Response.json(path === listPath ? list([]) : {items: [entry], total: 1}), "/tools/files?tx=../")
  await screen.findByText("交易编号无效，请重新选择")
  fireEvent.click(await screen.findByText("午餐"))
  await screen.findByText("这笔交易还没有附件")
  choose("拍摄票据", new File(["abc"], "local.png", { type: "image/png" }))
  fireEvent.click(button("更换交易"))
  fireEvent.click(await screen.findByText("午餐"))
  await screen.findByText("这笔交易还没有附件")
  expect(screen.queryByText("local.png")).toBeNull()
  expect(calls.mock.calls.every(([, init]) => init.method === "GET")).toBe(true)
})

it("超出整本容量时阻止写入，切换交易后拒绝回显无权限的旧附件", async () => {
  let revoked = false
  const calls = mount((path) => {
    if (path !== listPath) return Response.json({ items: [entry], total: 1 })
    if (revoked) return Response.json({ error: { message: "没有此账本的权限" } }, { status: 403 })
    return Response.json({ ...list([pic]), used_bytes: (48 << 20) - 1 })
  })
  await screen.findByText("receipt-42.png")
  choose("拍摄票据", new File(["abc"], "local.png", { type: "image/png" }))
  screen.getByText("账本剩余容量不足，请先清理附件")
  expect(button("上传原件").hasAttribute("disabled")).toBe(true)
  revoked = true
  fireEvent.click(button("更换交易"))
  fireEvent.click(await screen.findByText("午餐"))
  await screen.findByText("没有此账本的权限")
  expect(screen.queryByText("receipt-42.png")).toBeNull()
  expect(calls.mock.calls.every(([, init]) => init.method === "GET")).toBe(true)
})
