// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import * as session from "@/platform/bookSession"
import { setActiveSyncUser, setAuthToken, setOfflineState } from "@/platform/bridge"
import type { InventoryItem } from "@/types/api"
import { InventoryImagePicker } from "./InventoryImagePicker"
import { InventoryItemCard } from "./InventoryItemCard"

const image_url = "/api/v1/inventory/items/7/image?v=a0b1c2d3e4f5"
const item: InventoryItem = {
  id: 7, name: "牙膏", category: "日用品", is_medicine: false, unit: "支", barcode: "", note: "", batches: [],
  needs_restock: false, snoozed_until: "", total_quantity: 3, earliest_expiry: "", urgency_status: "no_expiry", image_url,
}
const child = { id: "c".repeat(32), name: "工作室", kind: "work", role: "owner" } as const
const pending = { image_base64: "YWJj", mime_type: "image/png", previewUrl: "data:image/png;base64,YWJj", bytes: 3 }
const create = vi.fn((blob: Blob) => "blob:local-" + blob.size)
const revoke = vi.fn()
const response = (bytes: string, type = "image/png") => new Response(bytes, { headers: { "Content-Type": type } })
const fetcher = vi.fn(async (_url: string, req: RequestInit) =>
  response(new Headers(req.headers).get("X-Book-ID") === "main" ? "AAA" : "BBBB"))
function card(url = image_url, style: "thumb" | "cover" | "ambient" = "ambient") {
  return <AppContext.Provider value={{ prefs: { ...defaults, inventory_card_style: style }, user: 8, quick: vi.fn(), update: vi.fn() }}>
    <InventoryItemCard item={{ ...item, image_url: url }} open={vi.fn()} />
  </AppContext.Provider>
}
function picker(url = image_url, local = false, removed = false) {
  return <InventoryImagePicker existingUrl={url} itemId={7} pending={local ? pending : null} removed={removed}
    onSelect={vi.fn()} onRemove={vi.fn()} onError={vi.fn()} />
}
const sources = () => [...document.querySelectorAll("img")].map(el => el.getAttribute("src"))

beforeEach(() => {
  setActiveSyncUser(8)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = create
    static revokeObjectURL = revoke
  })
  vi.stubGlobal("fetch", fetcher)
})
afterEach(() => {
  cleanup()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
})

it("两个账本同号同 URL 的图片不同，卡片、灯箱和编辑共用当前账本请求，最后一个视图卸载才释放", async () => {
  const view = render(<>{card()}{picker()}</>)
  await waitFor(() => expect(sources()).toEqual(Array(3).fill("blob:local-3")))
  fireEvent.click(screen.getByRole("button", { name: "查看牙膏大图" }))
  expect(sources()).toEqual(Array(4).fill("blob:local-3"))
  expect(fetcher).toHaveBeenCalledOnce()
  expect(create).toHaveBeenCalledOnce()
  vi.spyOn(session, "currentBook").mockReturnValue(child)
  view.rerender(<>{card(image_url, "cover")}{picker()}</>)
  expect(sources()).not.toContain("blob:local-3")
  await waitFor(() => expect(sources()).toEqual(["blob:local-4", "blob:local-4"]))
  expect(revoke).toHaveBeenCalledWith("blob:local-3")
  expect(fetcher.mock.calls.map(([url, req]) => [url, req.cache, req.credentials,
    new Headers(req.headers).get("X-Book-ID"), new Headers(req.headers).get("X-Expected-User")])).toEqual([
    [image_url, "no-store", "same-origin", "main", "8"], [image_url, "no-store", "same-origin", child.id, "8"],
  ])
  view.rerender(<>{card(image_url, "thumb")}</>)
  expect(sources()).toEqual(["blob:local-4"])
  expect(revoke).toHaveBeenCalledOnce()
  view.unmount()
  expect(revoke.mock.calls).toEqual([["blob:local-3"], ["blob:local-4"]])
})

it("原生请求携带令牌，不用 Cookie 或远端直链", async () => {
  vi.spyOn(session, "native", "get").mockReturnValue(true)
  vi.spyOn(session, "currentBook").mockReturnValue(child)
  setAuthToken("mock-token")
  render(picker())
  await waitFor(() => expect(sources()).toEqual(["blob:local-4"]))
  const req = fetcher.mock.calls[0][1]
  expect(new Headers(req.headers).get("Authorization")).toBe("Bearer mock-token")
  expect(new Headers(req.headers).get("X-Book-ID")).toBe(child.id)
  expect(req.credentials).toBe("omit")
})

it("只接受本物品图片路径，本地压缩预览不通过服务端取图", () => {
  const view = render(<></>)
  for (const url of ["https://example.invalid/a", "//example.invalid/a", "blob:a", "data:image/png;base64,YQ==",
    "/api/v1/inventory/items/6/image", image_url + "&token=bad", image_url + "#x", "/api/v1/auth/status",
    "/api/v1/inventory/items/7/../image", "/api/v1/inventory/items/7/image?v=%2f"]) {
    view.rerender(<>{card(url)}{picker(url)}</>)
    expect(sources()).toEqual([])
  }
  view.rerender(picker(image_url, true))
  expect(sources()).toEqual([pending.previewUrl])
  view.rerender(picker(image_url, false, true))
  expect(sources()).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  expect(revoke).not.toHaveBeenCalled()
})

it.each(["卸载", "切换", "过期"])("%s时拒绝迟到的图片正文，不创建孤立的对象 URL", async reason => {
  let finish!: (body: Blob) => void
  const late = response("old")
  const read = vi.spyOn(late, "blob").mockImplementation(() => new Promise(resolve => { finish = resolve }))
  fetcher.mockResolvedValueOnce(late)
  const view = render(card())
  await waitFor(() => expect(read).toHaveBeenCalledOnce())
  if (reason === "切换") {
    vi.spyOn(session, "currentBook").mockReturnValue(child)
    view.rerender(card())
  } else if (reason === "过期") {
    setActiveSyncUser(0)
    window.dispatchEvent(new Event("expired"))
  } else view.unmount()
  await act(async () => finish(new Blob(["old"], { type: "image/png" })))
  expect(create.mock.calls.some(([blob]) => blob.size === 3)).toBe(false)
  expect(sources()).toEqual(reason === "切换" ? ["blob:local-4", "blob:local-4"] : [])
})

it("401 通知登录过期，非法类型或空响应不插入页面", async () => {
  const expired = vi.fn()
  window.addEventListener("expired", expired, { once: true })
  fetcher.mockResolvedValueOnce(Response.json({}, { status: 401 }))
  const view = render(card())
  await waitFor(() => expect(expired).toHaveBeenCalledOnce())
  fetcher.mockResolvedValueOnce(response("<svg/>", "image/svg+xml")).mockResolvedValueOnce(response(""))
  view.rerender(card(image_url.replace("a0", "b0")))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  view.rerender(card(image_url.replace("a0", "c0")))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3))
  expect(sources()).toEqual([])
  expect(create).not.toHaveBeenCalled()
})

it("滚动接近卡片时才开始下载，禁止重定向，最后一个视图卸载时中止下载", async () => {
  let enter!: (rows: { isIntersecting: boolean }[]) => void
  const stop = vi.fn()
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof enter) { enter = callback }
    observe() {}
    disconnect() { stop() }
  })
  let finish!: (res: Response) => void
  fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const view = render(card())
  enter([{ isIntersecting: false }])
  expect(fetcher).not.toHaveBeenCalled()
  enter([{ isIntersecting: true }])
  expect(stop).toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledOnce()
  const req = fetcher.mock.calls[0][1]
  expect(req.redirect).toBe("error")
  expect(req.signal?.aborted).toBe(false)
  view.unmount()
  expect(req.signal?.aborted).toBe(true)
  await act(async () => finish(response("late")))
  expect(create).not.toHaveBeenCalled()
})

it("已呈现图片在会话过期时立即从卡片、编辑和灯箱撤下并且只回收一次", async () => {
  const view = render(<>{card()}{picker()}</>)
  fireEvent.click(await screen.findByRole("button", { name: "查看牙膏大图" }))
  expect(sources()).toHaveLength(4)
  act(() => {
    setActiveSyncUser(0)
    window.dispatchEvent(new Event("expired"))
  })
  expect(sources()).toHaveLength(0)
  expect(screen.queryByRole("dialog")).toBeNull()
  view.unmount()
  expect(revoke.mock.calls).toEqual([["blob:local-3"]])
})
