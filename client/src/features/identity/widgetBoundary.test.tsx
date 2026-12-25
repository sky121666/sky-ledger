// @vitest-environment jsdom
import { app, ios, user } from "@/test/mobileSession"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { toast } from "sonner"
import { client, defaults, monthISO } from "@/core"
import { verifyPrincipal } from "@/platform/bookSession"

const current = { month: monthISO(), today_expense_cents: 1850 }
const key = [`widgets/bundle?month=${current.month}`]
const clear = { json: "" }
const visible = { json: JSON.stringify(current) }

function expectOnlyClears() {
  expect(ios.syncWidgetBundle).toHaveBeenCalled()
  for (const call of ios.syncWidgetBundle.mock.calls) expect(call).toEqual([clear])
}

it.each([200, 503])("hide_amounts 清空旧原生金额，不依赖新 bundle 的 HTTP %i", async code => {
  const mock = globalThis.fetch
  let snapshot = "prior"
  let requested = false
  ios.syncWidgetBundle.mockImplementation(async ({ json }: { json: string }) => { snapshot = json })
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("auth/preferences")) return Response.json({ ...defaults, hide_amounts: true })
    if (url.includes("widgets/bundle")) {
      requested = true
      return Response.json(code === 200 ? current : { error: "fixture" }, { status: code })
    }
    return mock(url, init)
  })
  render(app)
  await screen.findByRole("button", { name: "退出登录" })
  await waitFor(() => expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true }))
  expect(requested).toBe(true)
  await waitFor(() => expect(snapshot).toBe(""))
  expectOnlyClears()
})

it("没有缓存时点击隐藏要立即清除，迟到的快照只能在主动恢复显示后写入", async () => {
  const mock = globalThis.fetch
  let finish!: () => void
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("widgets/bundle")) return new Promise<Response>(resolve => { finish = () => resolve(Response.json(current)) })
    if (url.endsWith("auth/preferences") && init?.method === "PUT") return new Response(String(init.body))
    return mock(url, init)
  })
  history.replaceState(null, "", "#/settings")
  render(app)
  const hide = await screen.findByRole("button", { name: "隐藏金额" })
  await waitFor(() => expect(client.getQueryData(["preferences"])).toEqual(defaults))
  ios.syncWidgetBundle.mockClear()
  fireEvent.click(hide)
  expectOnlyClears()
  await waitFor(() => expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true }))
  await act(async () => finish())
  await waitFor(() => expect(client.getQueryData(key)).toEqual(current))
  expectOnlyClears()
  fireEvent.click(screen.getByRole("button", { name: "显示金额" }))
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
})

it.each([200, 503])("隐藏后，旧偏好 GET 迟到及偏好保存 HTTP %i 都不能恢复金额", async code => {
  const mock = globalThis.fetch
  let finish!: () => void
  let stale = false
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("auth/preferences") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      return body.hide_amounts && code === 503
        ? Response.json({ error: { message: "偏好保存失败" } }, { status: 503 })
        : Response.json(body)
    }
    if (url.endsWith("auth/preferences") && stale) {
      return new Promise<Response>(resolve => { finish = () => resolve(Response.json(defaults)) })
    }
    return mock(url, init)
  })
  history.replaceState(null, "", "#/settings")
  render(app)
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  ios.syncWidgetBundle.mockClear()
  stale = true
  const refetch = client.refetchQueries({ queryKey: ["preferences"] })
  fireEvent.click(screen.getByRole("button", { name: "隐藏金额" }))
  expectOnlyClears()
  if (code === 503) await screen.findByText("偏好保存失败")
  else await waitFor(() => expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true }))
  await act(async () => { finish(); await refetch })
  if (code === 200) expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true })
  await act(async () => { await client.refetchQueries({ queryKey: key }) })
  expectOnlyClears()
  fireEvent.click(screen.getByRole("button", { name: "显示金额" }))
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
})

it.each(["成员", "其他用户"])("从主用户切至%s时，新快照缺失也必须清空旧金额", async target => {
  const mock = globalThis.fetch
  let missing = false
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (missing && url.includes("widgets/bundle")) return Response.json({}, { status: 503 })
    return mock(url, init)
  })
  render(app)
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  ios.syncWidgetBundle.mockClear()
  missing = true
  const next = target === "成员" ? user : { ...user, id: 2 }
  const book = target === "成员" ? { id: "a".repeat(32), name: "家庭", role: "viewer", kind: "family" } as const : undefined
  act(() => {
    verifyPrincipal(next.id, book, true)
    client.setQueryData(["status"], { initialized: true, authenticated: true, user: next, book })
  })
  if (book) await screen.findByText(/你有只读权限/)
  else await waitFor(() => expect(client.getQueryState(key)?.status).toBe("error"))
  expectOnlyClears()
})

it("月份不符的快照不可显示，后续匹配当月的快照照常同步", async () => {
  const mock = globalThis.fetch
  const wrong = { month: "2001-02", today_expense_cents: 500 }
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.includes("widgets/bundle") ? Response.json(wrong) : mock(url, init))
  history.replaceState(null, "", "#/settings")
  render(app)
  await waitFor(() => expect(client.getQueryData(key)).toEqual(wrong))
  await screen.findByRole("button", { name: "隐藏金额" })
  act(() => { client.setQueryData(key, current) })
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  expect(ios.syncWidgetBundle).not.toHaveBeenCalledWith({ json: JSON.stringify(wrong) })
})

it("保存隐藏成功后，断网回读之前的可见偏好不能恢复金额", async () => {
  const mock = globalThis.fetch
  let offline = false
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (offline) throw new TypeError("offline")
    if (url.endsWith("auth/preferences") && init?.method === "PUT") return new Response(String(init.body))
    return mock(url, init)
  })
  history.replaceState(null, "", "#/settings")
  render(app)
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  ios.syncWidgetBundle.mockClear()
  fireEvent.click(screen.getByRole("button", { name: "隐藏金额" }))
  await waitFor(() => expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true }))
  offline = true
  await act(async () => { await client.refetchQueries({ queryKey: ["preferences"] }) })
  expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true })
  expectOnlyClears()
})

it("断网点击显示金额仅在应用内解除遮蔽，不向原生小组件写入金额且提示非错误，联网后自动重放同步", async () => {
  for (const k of Object.keys(localStorage)) if (k.includes("sky_hide_override_v1") || k.includes("sky_pending_prefs_v1")) localStorage.removeItem(k)
  const mock = globalThis.fetch
  let offline = false
  let remotePrefs = { ...defaults }
  const puts: Array<Record<string, unknown>> = []
  const message = vi.spyOn(toast, "message").mockReturnValue("m1")
  const error = vi.spyOn(toast, "error").mockReturnValue("e1")
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (offline) throw new TypeError("offline")
    if (url.endsWith("auth/preferences") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body))
      puts.push(body)
      remotePrefs = body
      return Response.json(remotePrefs)
    }
    if (url.endsWith("auth/preferences")) return Response.json(remotePrefs)
    return mock(url, init)
  })
  history.replaceState(null, "", "#/settings")
  render(app)
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  ios.syncWidgetBundle.mockClear()
  fireEvent.click(await screen.findByRole("button", { name: "隐藏金额" }))
  await waitFor(() => expect(client.getQueryData(["preferences"])).toMatchObject({ hide_amounts: true }))
  offline = true
  fireEvent.click(screen.getByRole("button", { name: "显示金额" }))
  await waitFor(() => expect(message).toHaveBeenCalledWith("已暂存本机，联网后同步", { id: "prefs-sync-offline" }))
  expect(error).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "隐藏金额" })).toBeTruthy()
  expectOnlyClears()

  offline = false
  act(() => { window.dispatchEvent(new Event("online")) })
  await waitFor(() => expect(puts.at(-1)).toMatchObject({ hide_amounts: false }))
  await waitFor(() => expect(ios.syncWidgetBundle).toHaveBeenLastCalledWith(visible))
  expect(Object.keys(localStorage).some((k) => k.includes("sky_pending_prefs_v1"))).toBe(false)
})
