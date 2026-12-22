// @vitest-environment jsdom
import { Capacitor } from "@capacitor/core"
import { QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { forgetPrincipal, verifyPrincipal } from "@/platform/bookSession"
import { setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import { MemberHome } from "./MemberHome"

const book = { id: "c".repeat(32), name: "冬日家庭账本", kind: "family", role: "editor" } as const
const status = { authenticated: true, user: { id: 2, display_name: "成员" }, book }
const card = { id: 1, name: "家庭日用", is_archived: false }
const wallet = { id: 2, name: "现金", is_archived: false }
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })

afterEach(() => {
  cleanup()
  client.clear()
  forgetPrincipal()
  setActiveSyncUser(0)
  setOfflineState(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function edit(rejection = 409, platform = "ios") {
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue(platform)
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  const viewport = Object.assign(new EventTarget(), { height: 874, offsetTop: 0 })
  vi.stubGlobal("innerHeight", 874)
  vi.stubGlobal("visualViewport", viewport)
  vi.stubGlobal("screen", { height: 874, width: 402 })
  verifyPrincipal(status.user.id, book, true)
  setActiveSyncUser(status.user.id)
  const source = { items: [card] }
  const writes: { body: unknown; key: string | null }[] = []
  client.setQueryData(["status"], status)
  client.setQueryData(["accounts"], { items: source.items })
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/v1/auth/status") return Response.json(status)
    if (url === "/api/v1/accounts") return Response.json(source)
    if (url === "/api/v1/transactions" && init.method === "POST") {
      const body = JSON.parse(String(init.body))
      writes.push({ body, key: new Headers(init.headers).get("Idempotency-Key") })
      if (writes.length === 1) return Response.json({ error: { code: String(rejection), message: "Posting rejected" } }, { status: rejection })
      return Response.json({ ...body, id: 5 }, { status: 201 })
    }
    return Response.json({ items: [] })
  })
  render(<QueryClientProvider client={client}>
    <ConfirmProvider><MemberHome user={status.user.id} verified /></ConfirmProvider>
  </QueryClientProvider>)
  const main = screen.getByRole("main")
  main.scrollTop = 82
  fireEvent.click(button("记一笔"))
  const amount = screen.getByLabelText<HTMLInputElement>("金额（元）")
  const note = screen.getByLabelText<HTMLInputElement>("备注")
  fireEvent.change(amount, { target: { value: "12.34" } })
  fireEvent.change(note, { target: { value: "WinterDraft1222" } })
  const resize = async (height: number, offsetTop: number, windowHeight = 874) => {
    vi.stubGlobal("innerHeight", windowHeight)
    vi.stubGlobal("screen", { height: windowHeight, width: 402 })
    Object.assign(viewport, { height, offsetTop })
    viewport.dispatchEvent(new Event("resize"))
    await waitFor(() => expect(screen.getByRole("dialog").style.maxHeight).toContain(height + "px"))
  }
  return { source, writes, amount, note, main, resize }
}

it("服务端 409 后确认原账户失效，同一 ID 恢复时清除冲突，原金额备注和幂等键不变", async () => {
  const { source, writes, amount, note } = edit()
  source.items = [{ ...card, is_archived: true }]
  fireEvent.click(button("保存"))
  await screen.findByText(/暂无可用账户/)
  expect(button("保存").disabled).toBe(true)
  source.items = [wallet, card]
  fireEvent.click(button("刷新账户"))
  await waitFor(() => expect(button("保存").disabled).toBe(false))
  expect(screen.getByRole("combobox", { name: "账户" }).textContent).toContain(card.name)
  expect(screen.queryByRole("alert")).toBeNull()
  expect(amount.value).toBe("12.34")
  expect(note.value).toBe("WinterDraft1222")
  expect(writes).toHaveLength(1)
  fireEvent.click(button("保存"))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(writes[0].key).toBeTruthy()
  expect(writes[0].body).toMatchObject({ account_id: 1, amount_cents: 1234, remark: "WinterDraft1222" })
  expect(writes).toEqual([writes[0], writes[0]])
})

it("409 后仅其他账户变化，仍显示服务端拒绝", async () => {
  const { source } = edit()
  source.items = [wallet, card]
  fireEvent.click(button("保存"))
  expect((await screen.findByRole("alert")).textContent).toBe("Posting rejected")
  await waitFor(() => expect(client.getQueryData(["accounts"])).toEqual(source))
  expect(screen.getByRole("alert").textContent).toBe("Posting rejected")
})

it.each([400, 503, 0])("其他拒绝或本地校验（%i）不因原账户失效再恢复而消失", async code => {
  const { source, amount } = edit(code)
  if (code) source.items = []
  else fireEvent.change(amount, { target: { value: "0" } })
  fireEvent.click(button("保存"))
  if (!code) {
    await screen.findByRole("alert")
    client.setQueryData(["accounts"], { items: [] })
  }
  await screen.findByText(/暂无可用账户/)
  source.items = [card]
  fireEvent.click(button("刷新账户"))
  await waitFor(() => expect(button("保存").disabled).toBe(false))
  expect(screen.getByRole("alert").textContent).toBe(code ? "Posting rejected" : "金额必须大于零")
})

it("iOS 备注键盘同步缩窗时仍为抽屉标题保留安全区，备注聚焦、保存固定", async () => {
  const { note, resize } = edit()
  const drawer = screen.getByRole("dialog")
  const body = note.closest<HTMLElement>(".overflow-y-auto")!
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 139, 402, 231))
  vi.spyOn(note, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, 565 - body.scrollTop, 362, 44))
  act(() => note.focus())
  await resize(470, 0, 470)
  expect(drawer.style.maxHeight).toContain("safe-area-inset-top")
  expect(document.querySelector<HTMLElement>("[data-vaul-overlay]")!.style.backgroundColor).not.toBe("")
  expect(drawer.style.bottom).toBe("")
  await waitFor(() => expect(note.getBoundingClientRect().bottom).toBeLessThan(370))
  expect(document.activeElement).toBe(note)
  expect(body.contains(button("保存"))).toBe(false)
})

it("iOS 数字键盘平移期间遮住底层文字，收起后恢复背景和流水位置", async () => {
  const { amount, resize, main } = edit()
  const overlay = document.querySelector<HTMLElement>("[data-vaul-overlay]")!
  const original = overlay.style.backgroundColor
  act(() => amount.focus())
  await resize(498, 170)
  expect(overlay.style.backgroundColor).not.toBe(original)
  expect(screen.getByRole("dialog").style.bottom).toBe("376px")
  expect(document.activeElement).toBe(amount)
  act(() => amount.blur())
  await resize(874, 0)
  expect(overlay.style.backgroundColor).toBe(original)
  expect(main.scrollTop).toBe(82)
})

it.each(["android", "web"])("%s 保留原抽屉高度、偏移和半透明背景", async platform => {
  const { resize } = edit(409, platform)
  await resize(498, 170)
  const drawer = screen.getByRole("dialog")
  expect(drawer.style.maxHeight).toBe("min(92dvh, 498px)")
  expect(drawer.style.bottom).toBe("206px")
  expect(document.querySelector<HTMLElement>("[data-vaul-overlay]")!.style.backgroundColor).toBe("")
})
