// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, defaults } from "./core"
import { ConfirmProvider } from "./components/ui"
import { Quick } from "./features/ledger"
import { compressReceiptImage, extractClipboardImage, MAX_RECEIPT_SOURCE_BYTES } from "./features/ledger/receiptImage"

const draft = {
  type: "income", amount_cents: 3189, occurred_on: "2026-06-01", remark: "项目奖金",
  suggested_account_name: "银行卡", suggested_account_id: 7,
  suggested_category_name: "奖金", suggested_category_id: 9, suggested_tags: ["工作", "奖励"],
}
const png = new File(["png"], "截图.png", { type: "image/png" })

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("拒绝 SVG、超大原图和无法压缩的超限图片", async () => {
  await expect(compressReceiptImage(new File(["svg"], "x.svg", { type: "image/svg+xml" }))).rejects.toThrow("SVG")
  const file = new File(["x"], "x.png", { type: "image/png" })
  vi.spyOn(file, "size", "get").mockReturnValueOnce(MAX_RECEIPT_SOURCE_BYTES + 1).mockReturnValue(2 << 20)
  await expect(compressReceiptImage(file)).rejects.toThrow("15 MB")
  await expect(compressReceiptImage(file)).rejects.toThrow("1.5 MB")
})

it("高清 JPEG 超过 900 KB 时从原图降档并释放临时 URL", async () => {
  vi.stubGlobal("Image", class {
    naturalWidth = 2000
    naturalHeight = 4000
    async decode() {}
  })
  const revoke = vi.fn()
  vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: revoke })
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: vi.fn(), drawImage } as unknown as CanvasRenderingContext2D)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementationOnce((cb) => cb(new Blob([new Uint8Array(901 << 10)])))
    .mockImplementationOnce((cb) => cb(new Blob(["jpeg"], { type: "image/jpeg" })))
  expect(await compressReceiptImage(png)).toMatchObject({ mime_type: "image/jpeg", bytes: 4 })
  expect(encode.mock.calls.map((call) => call.slice(1))).toEqual([["image/jpeg", 0.84], ["image/jpeg", 0.72]])
  expect(drawImage.mock.calls.map((call) => call.slice(-2))).toEqual([[720, 1440], [540, 1080]])
  expect(revoke).toHaveBeenCalledWith("blob:test")
})

async function setup(response: unknown = { source: "ai", draft }, hidden = false) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const fetch = vi.fn(async (url: string, _init: RequestInit) => {
    if (url.endsWith("quick-entry")) return Response.json(response)
    if (url.endsWith("transactions")) return Response.json({ id: 12 })
    if (url.endsWith("ai/providers")) return Response.json({ items: [] })
    if (url.includes("tags")) return Response.json({ items: [] })
    const account = url.includes("accounts")
    return Response.json({ items: [
      { id: 1, name: "默认", icon: "wallet" },
      { id: account ? 7 : 9, name: account ? "银行卡" : "奖金", icon: "wallet" },
    ] })
  })
  vi.stubGlobal("fetch", fetch)
  const close = vi.fn()
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ user: 1, prefs: { ...defaults, hide_amounts: hidden }, quick: vi.fn(), update: vi.fn() }}>
          <ConfirmProvider>
            <Quick close={close} initialAiOpen initial={{ tags: ["原有", "工作"] }} />
          </ConfirmProvider>
        </AppContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const input = await screen.findByPlaceholderText("例如：昨天午饭 28 元")
  const body = (path: string) => JSON.parse(String(fetch.mock.calls.find(([url]) => url.endsWith(path))?.[1].body))
  return { input, body, close }
}

async function paste(input: HTMLElement) {
  fireEvent.paste(input, { clipboardData: { items: [
    { kind: "string", type: "text/plain" },
    { kind: "file", type: png.type, getAsFile: () => png },
  ] } })
  const preview = await screen.findByAltText("小票预览")
  expect(preview.getAttribute("src")).toBe("data:image/png;base64,cG5n")
  expect(screen.getByText("截图.png")).toBeTruthy()
  expect(screen.getByText("1 KB")).toBeTruthy()
}

it("粘贴截图后可仅凭图片识别，回填并提交全部字段及去重标签", async () => {
  const { input, body, close } = await setup()
  await paste(input)
  fireEvent.click(screen.getByText("识别"))
  expect(await screen.findByText("AI 视觉")).toBeTruthy()
  expect(body("quick-entry")).toEqual({ text: "", image_base64: "cG5n", mime_type: "image/png" })
  expect(screen.getByText("奖金 · 银行卡 · 2026-06-01")).toBeTruthy()
  expect(screen.getByText("#奖励")).toBeTruthy()
  fireEvent.click(screen.getByText("回填"))
  fireEvent.click(screen.getByText("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(body("transactions")).toMatchObject({
    type: "income", amount_cents: 3189, occurred_on: "2026-06-01", remark: "项目奖金",
    account_id: 7, category_id: 9, tags: ["原有", "工作", "奖励"],
  })
})

it("拖入小票后遵守隐藏金额偏好，支持手动查看，移除图片时清空结果", async () => {
  const secretFile = new File(["png"], "小票31.89.png", { type: "image/png" })
  const { input } = await setup({ source: "ai", draft: { ...draft, remark: "早餐12元" } }, true)
  fireEvent.drop(input, { dataTransfer: { files: [secretFile] } })
  const preview = await screen.findByAltText("小票预览")
  expect(preview.className).toContain("blur-md")
  expect(screen.getByText("已选小票图片（已遮蔽）")).toBeTruthy()
  fireEvent.click(screen.getByText("识别"))
  await screen.findByText("AI 视觉")
  expect(screen.getByText("****")).toBeTruthy()
  expect(screen.getByText("识别摘要已隐藏")).toBeTruthy()
  expect(document.body.textContent).not.toContain("31.89")
  expect(document.body.textContent).not.toContain("小票31.89.png")
  expect(document.body.textContent).not.toContain("早餐12元")
  fireEvent.click(screen.getByText("查看"))
  expect(screen.getByAltText("小票预览").className).not.toContain("blur-md")
  expect(screen.getByText("小票31.89.png")).toBeTruthy()
  expect(screen.getByText("早餐12元")).toBeTruthy()
  expect(document.body.textContent).toContain("31.89")
  fireEvent.click(screen.getByText("移除"))
  expect(screen.queryByText("回填")).toBeNull()
  expect(screen.queryByAltText("小票预览")).toBeNull()
})

it("保存并继续后重置 AI 小票图片与识别状态", async () => {
  const { input, close } = await setup()
  await paste(input)
  fireEvent.click(screen.getByText("识别"))
  fireEvent.click(await screen.findByText("回填"))
  fireEvent.click(screen.getByText("保存并继续"))
  await waitFor(() => expect(screen.queryByAltText("小票预览")).toBeNull())
  expect(screen.queryByText("回填")).toBeNull()
  expect(close).not.toHaveBeenCalled()
})

it("选择图片后零金额响应显示诊断与配置入口", async () => {
  const { close } = await setup({ source: "local", draft: { amount_cents: 0 }, message: "请设置视觉模型" })
  fireEvent.change(screen.getByLabelText("上传小票"), { target: { files: [png] } })
  await screen.findByAltText("小票预览")
  fireEvent.click(screen.getByText("识别"))
  expect((await screen.findByRole("alert")).textContent).toContain("请设置视觉模型")
  expect(screen.queryByText("回填")).toBeNull()
  const link = screen.getByText("前往配置")
  expect(link.getAttribute("href")).toBe("/settings?tab=ai")
  fireEvent.click(link)
  expect(await screen.findByRole("dialog", { name: "AI 快记 · 服务商" })).toBeTruthy()
  fireEvent.click(screen.getByText("返回记账"))
  expect(screen.getByAltText("小票预览")).toBeTruthy()
  expect(screen.getByText("确认识别")).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
})

it("转账回填推荐转出账户后，转入账户保持不同", async () => {
  const { input, body, close } = await setup({
    source: "ai", draft: { ...draft, type: "transfer", suggested_category_id: null },
  })
  await paste(input)
  fireEvent.click(screen.getByText("识别"))
  fireEvent.click(await screen.findByText("回填"))
  fireEvent.click(screen.getByText("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(body("transactions")).toMatchObject({ type: "transfer", account_id: 7, to_account_id: 1, category_id: null })
})

it.each([
  ["image/jpg", "/9j/", "image/jpeg"],
  ["IMAGE/PJPEG; quality=80", "/9j/", "image/jpeg"],
  ["", "/9j/", "image/jpeg"],
  ["", "iVBORw0KGgo=", "image/png"],
  ["", "R0lGODdh", "image/gif"],
  ["", "R0lGODlh", "image/gif"],
  ["", "UklGRgAAAABXRUJQ", "image/webp"],
])("无 Canvas 时规范化 %s 和文件头 %s", async (type, base64, mime) => {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const file = new File([bytes], "相册文件", { type })
  expect(await compressReceiptImage(file)).toMatchObject({
    mime_type: mime, image_base64: base64, previewUrl: `data:${mime};base64,${base64}`,
  })
})

it.each([
  ["x.SVG", "png"],
  ["x.png", "\ufeff  \n<svg/>"],
  ["x.jpg", "  <?xml version='1.0'?><svg/>"],
])("拒绝空 MIME 的 SVG 文件 %s", async (name, content) => {
  await expect(compressReceiptImage(new File([content], name))).rejects.toThrow("SVG")
})

it.each(["image/jpg", "image/pjpeg", ""])("粘贴文件支持 %s 与位图扩展名", (type) => {
  const file = new File(["photo"], "相册.JPEG", { type })
  const item = { kind: "file", type, getAsFile: () => file }
  for (const clipboardData of [{ items: [item] }, { files: [file] }]) {
    expect(extractClipboardImage({ clipboardData } as unknown as ClipboardEvent)).toBe(file)
  }
})

it("粘贴无扩展名且空 MIME 的图片可进入魔数检测", async () => {
  const bytes = Uint8Array.from(atob("/9j/"), (char) => char.charCodeAt(0))
  const file = new File([bytes], "blob", { type: "" })
  const clipboardData = { items: [{ kind: "file", type: "", getAsFile: () => file }] }
  const extracted = extractClipboardImage({ clipboardData } as unknown as ClipboardEvent)
  expect(extracted).toBe(file)
  expect(await compressReceiptImage(extracted!)).toMatchObject({ mime_type: "image/jpeg", image_base64: "/9j/" })
})
