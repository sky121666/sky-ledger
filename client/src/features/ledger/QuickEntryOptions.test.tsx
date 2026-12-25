// @vitest-environment jsdom
import { expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { client } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { Settings } from "@/features/settings"
import { button, fetchMock, mount, writes } from "@/test/quickEntry"

it("手机金额、分类、账户和保存保持可访问，按可见视口抬高底栏", async ({ onTestFinished }) => {
  const prior = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView")
  const scroll = vi.fn()
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll })
  onTestFinished(() => {
    if (prior) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", prior)
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  })
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 767px)", addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("innerHeight", 844)
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 })
  vi.stubGlobal("visualViewport", viewport)
  mount()
  const amount = screen.getByLabelText("金额（元）")
  expect(amount.getAttribute("inputmode")).toBe("decimal")
  expect(within(screen.getByRole("group", { name: "分类" })).getByRole("button", { pressed: true }).textContent).toBe("餐饮")
  expect(within(screen.getByRole("group", { name: "付款账户" })).getByRole("button", { pressed: true }).textContent).toBe("储蓄卡")
  expect(screen.queryByLabelText("备注")).toBeNull()
  expect(button("保存").closest("form")).toBeNull()
  act(() => {
    amount.focus()
    viewport.height = 466
    viewport.dispatchEvent(new Event("resize"))
  })
  await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: "center", inline: "nearest", behavior: "auto" }))
  expect(scroll.mock.contexts).toContain(amount)
  const drawer = screen.getByRole("dialog")
  expect(drawer.style.bottom).toBe("378px")
  expect(drawer.style.maxHeight).toContain("466px")
  const body = amount.closest<HTMLElement>('[data-slot="dialog-content"] > .overflow-y-auto')!
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 390, 320))
  const pageTop = document.documentElement.scrollTop
  const calls = scroll.mock.calls.length
  fireEvent.click(screen.getByText("更多设置"))
  const note = screen.getByLabelText("备注")
  vi.spyOn(note, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 400 - body.scrollTop, 390, 44))
  await waitFor(() => expect(body.scrollTop).toBe(76))
  expect(note.getBoundingClientRect().bottom).toBe(body.getBoundingClientRect().bottom - 12)
  expect(document.activeElement).not.toBe(note)
  expect(document.documentElement.scrollTop).toBe(pageTop)
  expect(scroll.mock.calls).toHaveLength(calls)
})

it("模板在用户打开后加载，只填入草稿，确认保存才入账", async () => {
  const { close } = mount({})
  expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/templates"))).toBe(false)
  fireEvent.click(button("模板"))
  fireEvent.click(await screen.findByText("通勤"))
  expect(writes()).toHaveLength(0)
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("2.50")
  fireEvent.click(button("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes()[0].body).toMatchObject({ amount_cents: 250, account_id: 2, category_id: 4, tags: ["上班"] })
})

it("配置默认服务商返回原手填草稿，小票只在内存中保留并等待明确确认", async () => {
  const { close } = mount({}, false, true)
  const input = screen.getByPlaceholderText("例如：昨天午饭 28 元")
  const requests = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/quick-entry"))
  fireEvent.change(screen.getByLabelText("金额（元）"), { target: { value: "18.5" } })
  fireEvent.change(screen.getByLabelText("备注"), { target: { value: "手填咖啡" } })
  fireEvent.change(input, { target: { value: "补充文本" } })
  const file = new File(["png"], "小票.png", { type: "image/png" })
  fireEvent.change(screen.getByLabelText("上传小票"), { target: { files: [file] } })
  await screen.findByAltText("小票预览")
  fireEvent.click(screen.getByText("识别"))
  fireEvent.click(await screen.findByText("前往配置"))
  fireEvent.click(await screen.findByText("立即添加"))
  expect(screen.queryByRole("dialog", { name: "新增服务商" })).toBeNull()
  const provider = within(await screen.findByRole("dialog", { name: "AI 快记 · 服务商" }))
  expect(provider.getByRole("heading", { name: "新增服务商" })).toBeTruthy()
  fireEvent.click(provider.getByText("OpenAI"))
  fireEvent.click(provider.getByRole("switch", { name: "默认服务商" }))
  fireEvent.click(provider.getByRole("switch", { name: "允许发送账单内容" }))
  fireEvent.click(provider.getByRole("button", { name: "保存" }))
  const confirm = await screen.findByRole("button", { name: "确认识别" })
  expect(close).not.toHaveBeenCalled()
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("18.5")
  expect((screen.getByLabelText("备注") as HTMLInputElement).value).toBe("手填咖啡")
  expect((input as HTMLInputElement).value).toBe("补充文本")
  expect(screen.getByAltText("小票预览").getAttribute("src")).toContain("cG5n")
  expect(JSON.stringify([localStorage, sessionStorage, history.state])).not.toContain("cG5n")
  expect(fetchMock.mock.calls.filter(([url]) => !url.endsWith("/quick-entry")).some(([, init]) => String(init.body).includes("cG5n"))).toBe(false)
  fireEvent.keyDown(input, { key: "Enter" })
  expect(requests()).toHaveLength(1)
  fireEvent.click(confirm)
  await waitFor(() => expect(requests()).toHaveLength(2))
  expect(requests()[1][1].body).toEqual(requests()[0][1].body)
})

it("设置链接可直接定位 AI 快记服务商", async () => {
  render(
    <MemoryRouter initialEntries={["/settings?tab=ai"]}>
      <QueryClientProvider client={client}><ConfirmProvider><Settings /></ConfirmProvider></QueryClientProvider>
    </MemoryRouter>,
  )
  expect(await screen.findByRole("dialog", { name: "模型服务" })).toBeTruthy()
  expect(await screen.findByText("外部模型")).toBeTruthy()
})

it("AI 回填仅高亮变化的金额与账户，保留手选分类并自动清除高亮", async () => {
  mount({ category_id: 3 }, false, true)
  const draft = {
    type: "expense", amount_cents: 2800, occurred_on: "2026-12-18", remark: "午饭",
    suggested_account_id: 2, suggested_category_id: 4, suggested_tags: [],
  }
  fetchMock.mockResolvedValueOnce(Response.json({ source: "ai", draft }))
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "午饭 28" } })
  fireEvent.click(button("识别"))
  expect(await screen.findByText("待填入")).toBeTruthy()
  fireEvent.click(button("回填"))
  const highlighted = () => document.querySelectorAll('[data-highlighted="true"]')
  expect(highlighted()).toHaveLength(2)
  expect(highlighted()[0].contains(screen.getByLabelText("金额（元）"))).toBe(true)
  expect(highlighted()[1]).toBe(button("现金"))
  expect(button("餐饮").getAttribute("aria-pressed")).toBe("true")
  await waitFor(() => expect(highlighted()).toHaveLength(0))
})
