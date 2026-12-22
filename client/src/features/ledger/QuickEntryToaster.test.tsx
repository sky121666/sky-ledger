// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { beforeEach, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { button, fill, mount, remove, transaction, writes } from "@/test/quickEntry"
import { dismissQuickSaved, showQuickSaved } from "./QuickEntrySaved"

beforeEach(() => {
  const style = document.createElement("style")
  // Vitest 默认跳过 CSS 转换，在 jsdom 中加载生产规则验证点击和可见性。
  style.textContent = readFileSync(`${import.meta.dirname}/QuickEntrySaved.css`, "utf8")
  document.head.append(style)
  return () => style.remove()
})

const receipts = () => toast.getToasts().filter((item) => "className" in item && item.className === "sky-quick-receipt")

function desktopToMobile() {
  const media = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal("matchMedia", () => media)
  return () => act(() => {
    media.matches = true
    media.dispatchEvent(Object.assign(new Event("change"), { matches: true }))
  })
}

it("同页新增、从明细编辑再删除，旧金额、撤销及改这笔均随成功操作退场", async () => {
  const { openRow } = mount()
  fireEvent.click(button("保存"))
  await screen.findByText("已记录 ¥18.50")
  expect(button("撤销")).toBeTruthy()
  const created = { ...transaction, client_key: writes()[0].headers.get("Idempotency-Key")! }
  act(() => openRow(created))
  fill("金额（元）", "16.50")
  fireEvent.click(button("保存"))
  await screen.findByText("已记录 ¥16.50")
  expect(receipts()).toHaveLength(1)
  await waitFor(() => expect(screen.queryByText("已记录 ¥18.50")).toBeNull())
  expect(screen.queryByText("撤销")).toBeNull()
  expect(button("改这笔")).toBeTruthy()

  act(() => openRow({ ...created, amount_cents: 1650 }))
  fireEvent.click(button("删除交易"))
  const dialog = within(await screen.findByRole("alertdialog"))
  expect(receipts()).toHaveLength(1)
  fireEvent.click(dialog.getByRole("button", { name: "删除" }))
  await screen.findByText("已删除")
  expect(remove).toHaveBeenCalledOnce()
  expect(receipts()).toHaveLength(0)
  await waitFor(() => expect(screen.queryByText("改这笔")).toBeNull())
  expect(screen.queryByText("已记录 ¥16.50")).toBeNull()
})

it("同一窗口从桌面切到窄屏，回执避开导航、键盘和新抽屉，关闭后仍可改这笔", async () => {
  const resize = desktopToMobile()
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 })
  vi.stubGlobal("innerHeight", 844)
  vi.stubGlobal("visualViewport", viewport)
  const { openRow, editTransaction } = mount()
  fireEvent.click(button("保存"))
  const receipt = () => screen.getByText("已记录 ¥18.50").closest<HTMLElement>("[data-sonner-toast]")!
  const toaster = () => receipt().closest<HTMLElement>("[data-sonner-toaster]")!
  await screen.findByText("已记录 ¥18.50")
  expect(toaster().dataset.yPosition).toBe("top")
  resize()
  expect(toaster().dataset.yPosition).toBe("bottom")
  for (const prefix of ["--offset", "--mobile-offset"]) {
    expect(toaster().style.getPropertyValue(prefix + "-bottom")).toBe("calc(env(safe-area-inset-bottom) + 80px)")
  }
  expect(getComputedStyle(toaster()).pointerEvents).toBe("none")
  await waitFor(() => expect(getComputedStyle(button("改这笔")).pointerEvents).toBe("auto"))
  act(() => openRow({ ...transaction, id: 99 }))
  const editor = await screen.findByRole("dialog", { name: "编辑交易" })
  expect(getComputedStyle(receipt()).visibility).toBe("hidden")
  fireEvent.click(within(editor).getByRole("button", { name: "关闭" }))
  await waitFor(() => expect(getComputedStyle(receipt()).visibility).toBe("visible"))
  act(() => {
    viewport.height = 466
    viewport.offsetTop = 28
    viewport.dispatchEvent(new Event("resize"))
  })
  expect(toaster().style.getPropertyValue("--mobile-offset-bottom")).toBe("calc(env(safe-area-inset-bottom) + 430px)")
  fireEvent.click(button("改这笔"))
  expect(editTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 42, amount_cents: 1850 }))
})

it.each([true, false])("撤销请求中切换断点防止重复提交，成功退场、失败恢复，success=%s", async (success) => {
  let resolve!: (response: Response) => void
  remove.mockImplementationOnce(() => new Promise<Response>((done) => { resolve = done }))
  const resize = desktopToMobile()
  const { editTransaction } = mount()
  fireEvent.click(button("保存"))
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }))
  await waitFor(() => expect(remove).toHaveBeenCalledOnce())
  resize()
  expect(button("撤销").closest<HTMLElement>("[data-sonner-toast]")!.dataset.yPosition).toBe("bottom")
  expect((button("撤销") as HTMLButtonElement).disabled).toBe(true)
  expect((button("改这笔") as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(button("撤销"))
  fireEvent.click(button("改这笔"))
  await act(async () => resolve(success ? Response.json({ ok: true })
    : Response.json({ error: { message: "暂时无法删除" } }, { status: 503 })))
  expect(remove).toHaveBeenCalledOnce()
  expect(editTransaction).not.toHaveBeenCalled()
  if (!success) {
    await screen.findByText("撤销失败，暂时无法删除")
    const error = toast.getToasts().find((item) => "type" in item && item.type === "error")!
    act(() => { toast.dismiss(error.id) })
    await screen.findByRole("button", { name: "撤销" })
    expect((button("撤销") as HTMLButtonElement).disabled).toBe(false)
    expect((button("改这笔") as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(button("撤销"))
  }
  await screen.findByText("已撤销这笔记账")
  expect(remove).toHaveBeenCalledTimes(success ? 1 : 2)
  expect(receipts()).toHaveLength(0)
  await waitFor(() => expect(screen.queryByText("改这笔")).toBeNull())
})

it("按用户和交易匹配，临时 ID 同步后仍能精确退场，不误清其他回执和错误", async () => {
  mount(transaction)
  const props = { user: 1, hidden: false, onEdit: vi.fn() }
  const saved = { local: true, clientKey: "before-sync", amountCents: 250, account: "现金" }
  act(() => {
    showQuickSaved({ ...props, saved })
    showQuickSaved({ ...props, saved: { ...saved, clientKey: "another", amountCents: 300, transaction, local: false } })
    toast.error("请求失败")
  })
  const error = await screen.findByText("请求失败")
  expect(getComputedStyle(error).pointerEvents).toBe("none")
  const synced = { ...transaction, id: 103, client_key: "before-sync" }
  dismissQuickSaved(2, synced)
  expect(receipts()).toHaveLength(2)
  dismissQuickSaved(1, synced)
  expect(receipts()).toHaveLength(1)
  await waitFor(() => expect(screen.queryByText("已记录 ¥2.50")).toBeNull())
  expect(screen.getByText("已记录 ¥3.00")).toBeTruthy()
  expect(screen.getByText("请求失败")).toBeTruthy()
})
