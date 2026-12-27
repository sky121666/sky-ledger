// @vitest-environment jsdom
import { Capacitor } from "@capacitor/core"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ResponsiveModal } from "./responsive-modal"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(platform = "ios", withFooter = true) {
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue(platform)
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {},
  }))
  const viewport = Object.assign(new EventTarget(), { height: 874, offsetTop: 0 })
  vi.stubGlobal("innerHeight", viewport.height)
  vi.stubGlobal("visualViewport", viewport)
  const close = vi.fn()
  const submit = vi.fn()
  const { unmount } = render(
    <ResponsiveModal title="编辑" onClose={close} footer={withFooter && <>
      <p role="alert">金额必须大于零</p>
      <button form="entry" type="submit">保存</button>
    </>}>
      <form id="entry" onSubmit={event => { event.preventDefault(); submit() }}>
        <input aria-label="名称" />
        <input aria-label="初始余额" inputMode="decimal" />
      </form>
    </ResponsiveModal>,
  )
  const name = screen.getByLabelText<HTMLInputElement>("名称")
  const amount = screen.getByLabelText<HTMLInputElement>("初始余额")
  name.scrollIntoView = vi.fn()
  amount.scrollIntoView = vi.fn()
  const body = amount.closest<HTMLElement>(".overflow-y-auto")!
  const drawer = screen.getByRole("dialog")
  function resize(height: number, offsetTop: number, innerHeight = 874) {
    act(() => {
      vi.stubGlobal("innerHeight", innerHeight)
      const event = viewport.height === height ? "scroll" : "resize"
      Object.assign(viewport, { height, offsetTop })
      viewport.dispatchEvent(new Event(event))
    })
  }
  return { close, submit, name, amount, body, drawer, resize, unmount }
}

it("iOS 数字键盘平移视口时，错误和保存始终留在可见底边，收起后解除限制", async () => {
  const { amount, resize, drawer, body, submit, close } = mount()
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "保存" })
  act(() => amount.focus())
  resize(498, 142)
  await waitFor(() => expect(drawer.style.maxHeight).toContain("498px"))
  expect(drawer.style.maxHeight).toContain("safe-area-inset-top")
  expect(drawer.style.bottom).toBe("376px")
  expect(body.contains(save)).toBe(false)
  expect(body.contains(screen.getByRole("alert"))).toBe(false)
  expect(save.form).toBe(amount.form)
  resize(498, 376)
  await act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  expect(drawer.style.bottom).toBe("376px")
  expect(document.activeElement).toBe(amount)
  fireEvent.click(save)
  expect(submit).toHaveBeenCalledOnce()
  act(() => amount.blur())
  resize(874, 0)
  await waitFor(() => expect(drawer.style.bottom).toBe(""))
  expect(drawer.style.maxHeight).toContain("874px")
  expect(drawer.style.height).toBe("")
  fireEvent.click(screen.getByRole("button", { name: "关闭" }))
  expect(close).toHaveBeenCalledOnce()
})

it("iOS 收键盘再输入初始余额，窗口同步缩小时只滚动正文，同一键盘切换焦点也能露出输入框", async () => {
  const { name, amount, body, drawer, resize } = mount()
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 115, 402, 288))
  vi.spyOn(name, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, 143 - body.scrollTop, 362, 44))
  vi.spyOn(amount, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, 389 - body.scrollTop, 362, 44))
  act(() => name.focus())
  resize(477, 0, 477)
  await waitFor(() => expect(drawer.style.maxHeight).toContain("477px"))
  act(() => name.blur())
  resize(874, 0)
  await waitFor(() => expect(drawer.style.maxHeight).toContain("874px"))
  act(() => amount.focus())
  resize(504, 0, 504)
  await waitFor(() => expect(amount.getBoundingClientRect().bottom).toBeLessThan(body.getBoundingClientRect().bottom))
  expect(drawer.style.bottom).toBe("")
  expect(amount.scrollIntoView).not.toHaveBeenCalled()
  body.scrollTop = 180
  act(() => name.focus())
  await waitFor(() => expect(name.getBoundingClientRect().top).toBeGreaterThan(body.getBoundingClientRect().top))
  expect(name.scrollIntoView).not.toHaveBeenCalled()
})

it("iOS 校验提示压缩正文时露出当前输入框，关闭抽屉后停止观察", async () => {
  const observers = new Map<Element, () => void>()
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe(target: Element) { observers.set(target, this.callback) }
    disconnect() {
      for (const [target, callback] of observers) if (callback === this.callback) observers.delete(target)
    }
  })
  const { amount, resize, body, unmount } = mount()
  act(() => amount.focus())
  resize(498, 142)
  await waitFor(() => expect(observers.has(body)).toBe(true))
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 130, 402, 240))
  vi.spyOn(amount, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, 343 - body.scrollTop, 362, 44))
  observers.get(body)!()
  expect(amount.getBoundingClientRect().bottom).toBeLessThan(body.getBoundingClientRect().bottom)
  expect(amount.scrollIntoView).not.toHaveBeenCalled()
  unmount()
  expect(observers.has(body)).toBe(false)
})

it.each([["android", true], ["ios", false]] as const)("%s 带底栏=%s 保持原来的视口偏移与居中逻辑", async (platform, withFooter) => {
  const { amount, drawer, resize } = mount(platform, withFooter)
  act(() => amount.focus())
  resize(420, 18)
  await waitFor(() => expect(amount.scrollIntoView).toHaveBeenCalledWith({ block: "center", inline: "nearest", behavior: "auto" }))
  expect(drawer.style.bottom).toBe("436px")
  expect(drawer.style.maxHeight).toBe("min(92dvh, 420px)")
})

it("桌面弹窗底栏位于滚动正文外，保存可提交正文中的表单", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  }))
  const submit = vi.fn()
  render(
    <ResponsiveModal title="记一笔" onClose={vi.fn()} footer={<button form="entry" type="submit">保存</button>}>
      <form id="entry" aria-label="交易" onSubmit={event => { event.preventDefault(); submit() }} />
    </ResponsiveModal>,
  )
  const form = screen.getByRole("form", { name: "交易" })
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "保存" })
  expect(form.closest(".overflow-y-auto")).not.toBeNull()
  expect(save.closest(".overflow-y-auto")).toBeNull()
  expect(save.form).toBe(form)
  fireEvent.click(save)
  expect(submit).toHaveBeenCalledOnce()
})

it("移动端抽屉移除遮罩动画冲突并具备满宽防边缘溢漏样式，MyGo iOS 启用 iOS 底栏视口处理", async () => {
  vi.stubGlobal("mygo", { platform: "ios" })
  const { amount, drawer, resize } = mount("web", true)
  const overlay = document.querySelector("[data-vaul-overlay]")
  expect(overlay?.className).not.toContain("sky-fade-anim")
  expect(drawer.className).toContain("left-0")
  expect(drawer.className).toContain("right-0")
  expect(drawer.className).toContain("max-w-none")
  expect(drawer.className).toContain("overflow-x-clip")
  expect(drawer.className).toContain("isolate")
  expect(drawer.className).toContain("bg-[var(--card)]")
  expect(drawer.querySelector(".overflow-y-auto")?.className).toContain("bg-[var(--card)]")

  act(() => amount.focus())
  resize(498, 142)
  await waitFor(() => expect(drawer.style.bottom).toBe("376px"))
  expect(drawer.style.maxHeight).toContain("safe-area-inset-top")
})
