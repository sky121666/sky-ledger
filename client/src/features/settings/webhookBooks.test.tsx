// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { client } from "@/core"
import * as session from "@/platform/bookSession"
import * as bridge from "@/platform/bridge"
import { WebhookTokenCard } from "./WebhookTokenCard"
import { buildCurlSnippet, buildShortcutConfig, webhookEndpoint } from "./webhookApi"

const book = { id: "ab".repeat(16), kind: "work", role: "owner", name: "工作账本" } as const
const header = `X-Book-ID: ${book.id}`

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("主账本沿用无账本头的快捷记账模板", () => {
  expect(buildCurlSnippet()).not.toContain("X-Book-ID")
  expect(buildCurlSnippet().split(" \\\n  ")).toEqual([
    `curl -X POST '${location.origin}/api/v1/webhooks/quick-record'`,
    "-H 'Authorization: Bearer sky_wh_YOUR_TOKEN'",
    "-H 'Content-Type: application/json'",
    `-d '{"text":"午饭麻辣烫28元"}'`,
  ])
  expect(JSON.parse(buildShortcutConfig()).headers).toEqual({
    Authorization: "Bearer sky_wh_YOUR_TOKEN",
    "Content-Type": "application/json",
  })
})

it("子账本 cURL 和快捷指令模板使用同一个账本头和占位令牌", () => {
  vi.spyOn(session, "currentBook").mockReturnValue(book)
  const curl = buildCurlSnippet()
  const config = JSON.parse(buildShortcutConfig())
  expect(curl).toContain(`-H '${header}'`)
  expect(curl).toContain("-H 'Authorization: Bearer sky_wh_YOUR_TOKEN'")
  expect(config.headers).toEqual({
    Authorization: "Bearer sky_wh_YOUR_TOKEN",
    "Content-Type": "application/json",
    "X-Book-ID": book.id,
  })
  expect(config.url).toBe(location.origin + "/api/v1/webhooks/quick-record")
})

it("创建卡片显示与请求相同的账本头，复制调用模板不会带出新令牌", async () => {
  vi.spyOn(session, "currentBook").mockReturnValue(book)
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal("navigator", { clipboard: { writeText } })
  const token = "sky_wh_demo"
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json(init.method === "POST" ? { token, item: { id: 1 } } : { items: [] }))
  vi.stubGlobal("fetch", fetch)
  render(<QueryClientProvider client={client}><WebhookTokenCard /></QueryClientProvider>)
  expect(screen.queryByText(header)).toBeTruthy()
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "工作" } })
  fireEvent.click(screen.getByRole("button", { name: "生成 Token" }))
  fireEvent.click(await screen.findByRole("button", { name: "复制 iOS 快捷指令 JSON" }))
  fireEvent.click(screen.getByRole("button", { name: "复制 cURL 命令" }))
  fireEvent.click(screen.getByRole("button", { name: "复制调用模板" }))
  const post = fetch.mock.calls.find(([, init]) => init.method === "POST")
  expect(post?.[0]).toBe("/api/v1/webhooks/tokens")
  expect(new Headers(post?.[1].headers).get("X-Book-ID")).toBe(book.id)
  const [shortcut, curl, template] = writeText.mock.calls.map(([text]) => text)
  expect(JSON.parse(shortcut).headers).toMatchObject({ "X-Book-ID": book.id, Authorization: `Bearer ${token}` })
  expect(curl).toContain(header)
  expect(curl).toContain(`Bearer ${token}`)
  expect(template).toContain(header)
  expect(template).not.toContain(token)
  expect(template).toContain("Bearer sky_wh_YOUR_TOKEN")
})

it("本机离线模式不展示无效 mygo 地址，展示 skyledger://quick-add 与云端提示", async () => {
  vi.spyOn(bridge, "hasLocalCore").mockReturnValue(true)
  vi.spyOn(bridge, "server").mockReturnValue("")
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal("navigator", { clipboard: { writeText } })

  expect(webhookEndpoint()).toBe("")
  render(<QueryClientProvider client={client}><WebhookTokenCard /></QueryClientProvider>)

  expect(screen.getByText("本机离线快捷指令")).toBeTruthy()
  expect(screen.getByText("skyledger://quick-add")).toBeTruthy()
  expect(screen.getByText("云端自动记账 Webhook")).toBeTruthy()
  expect(screen.queryByText(/webhooks\/quick-record/)).toBeNull()
  expect(screen.queryByText(/mygo/i)).toBeNull()
  expect(screen.queryByRole("button", { name: "生成 Token" })).toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "一键复制" }))
  expect(writeText).toHaveBeenCalledWith("skyledger://quick-add")
})
