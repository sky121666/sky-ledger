// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/ui"
import { client } from "@/core"
import { getActiveSyncUser, setActiveSyncUser } from "@/platform/bridge"
import * as store from "@/platform/offlineStore"
import * as session from "@/platform/bookSession"
import { isReplacingLedger } from "@/platform/syncGate"
import { Tool } from "."
import type { Config } from "./api"

const config: Config = {
  revision: "v1", kind: "webdav", endpoint: "https://dav.invalid/ledger/", region: "", bucket: "", prefix: "",
  allow_private_ip: false, secure_transport: true,
}
const file = { name: "test.enc", exported_at: "2026-03-05T12:00:00Z", size_bytes: 4096, sha256: "a".repeat(64) }
const find = (name: string) => screen.findByRole("button", { name })
async function click(name: string) { fireEvent.click(await find(name)) }
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

function mount({ secure = true, transport = true, configured = true, book = "main", expired = false, member = false } = {}) {
  const calls: { path: string; method: string; payload?: unknown; locked: boolean }[] = []
  const reload = vi.fn()
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("location", { protocol: secure ? "https:" : "http:", reload })
  vi.spyOn(session, "isBookMember").mockReturnValue(member)
  const list = vi.spyOn(store, "listOutbox").mockResolvedValue([])
  const clear = vi.spyOn(store, "clearScopeSnapshots").mockResolvedValue()
  setActiveSyncUser(5)
  client.setQueryData(["accounts"], { items: [{ id: 1 }] })
  client.setQueryData(["status"], { authenticated: true, user: { id: 5 } })
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.split("/api/v1/backup/remote/")[1]
    const payload = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, method: init.method!, payload, locked: isReplacingLedger() })
    if (path === "config") {
      if (init.method === "PUT") {
        const { username, secret, ...rest } = payload
        return Response.json({ ...rest, revision: "v2", secure_transport: true })
      }
      return Response.json({ ...config, revision: configured ? "v1" : "", endpoint: configured ? config.endpoint : "", secure_transport: transport })
    }
    if (path === "test") return Response.json({ ok: true })
    if (path === "list") return Response.json({ items: [file] })
    if (path === "upload") return Response.json(file)
    if (path === "preview") return Response.json({
      book_id: book, file, counts: { transactions: 21, accounts: 4 }, token: "test-ticket",
      expires_at: new Date(Date.now() + 600000).toISOString(),
    })
    if (path === "restore") {
      if (expired) return Response.json({ error: { message: "预览已失效或账本已更新，请重新预览" } }, { status: 409 })
      return Response.json({ counts: { transactions: 21, accounts: 4 } })
    }
    throw Error("非预期路径 " + url)
  })
  render(<ConfirmProvider><Tool /></ConfirmProvider>)
  return { calls, list, clear, reload }
}

async function preview() {
  await click("查看列表")
  await click("校验并预览")
}

it("校验后明确确认才发出恢复，重查队列，在替换锁内提交并清除旧快照", async () => {
  const { calls, clear, reload, list } = mount()
  await preview()
  await screen.findByText(/主账本 · 完整性校验通过/)
  expect(screen.getByText("21")).toBeTruthy()
  expect(document.body.textContent).not.toContain("test-ticket")
  await click("恢复此备份")
  expect((await screen.findByRole("alertdialog")).textContent).toContain(file.sha256.slice(0, 12))
  await click("取消")
  expect(calls.map(c => c.path)).toEqual(["config", "list", "preview"])
  expect(clear).not.toHaveBeenCalled()
  await click("恢复此备份")
  await click("替换并恢复")
  await waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(calls.at(-1)).toEqual({
    path: "restore", method: "POST", locked: true,
    payload: { name: file.name, revision: "v1", token: "test-ticket", confirm: true },
  })
  expect(list.mock.calls).toEqual([["web:5"], ["web:5"], ["web:5"]])
  expect(clear).toHaveBeenCalledWith("web:5")
  expect(client.getQueryData(["accounts"])).toBeUndefined()
  expect(client.getQueryData(["status"])).toBeTruthy()
  expect(getActiveSyncUser()).toBe(0)
})

it("确认过程中登录身份变化，阻止恢复且不清空本地账本", async () => {
  const { calls, clear } = mount()
  await preview()
  await click("恢复此备份")
  await screen.findByRole("alertdialog")
  setActiveSyncUser(7)
  await click("替换并恢复")
  expect((await screen.findByRole("alert")).textContent).toContain("账本已切换")
  expect(calls.some(c => c.path === "restore")).toBe(false)
  expect(clear).not.toHaveBeenCalled()
})

it("过期的预览被服务器拒绝后，丢弃失效令牌，不清空缓存且必须重新预览", async () => {
  const { clear, reload } = mount({ expired: true })
  await preview()
  await click("恢复此备份")
  await click("替换并恢复")
  expect((await screen.findByRole("alert")).textContent).toContain("预览已失效")
  expect(screen.queryByText("恢复此备份")).toBeNull()
  expect(await find("校验并预览")).toBeTruthy()
  expect(clear).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
  expect(client.getQueryData(["accounts"])).toBeTruthy()
})

it("预览拒绝跨账本数据", async () => {
  mount({ book: "b".repeat(32) })
  await preview()
  expect((await screen.findByRole("alert")).textContent).toContain("预览与所选备份不匹配")
  expect(screen.queryByText("恢复此备份")).toBeNull()
})

it("成员不读取连接设置", async () => {
  const { calls } = mount({ member: true })
  expect(screen.getByRole("alert").textContent).toContain("仅账本所有者")
  expect(calls).toHaveLength(0)
})

it.each([[false, true], [true, false]])("前端安全连接 %s 服务端安全连接 %s 不提交凭据，已配置命令仍可用", async (secure, transport) => {
  const { calls } = mount({ secure, transport })
  expect((await screen.findByRole("alert")).textContent).toContain("HTTPS")
  expect(screen.queryByText("修改连接")).toBeNull()
  expect(screen.queryByLabelText("密码或应用专用密码")).toBeNull()
  await click("测试连接")
  await screen.findByText(/连接成功/)
  expect(calls.at(-1)?.payload).toEqual({ revision: "v1" })
})

it("WebDAV 切换到 S3 或更改目标需重输凭据，上传只附带保存后的配置版本", async () => {
  const { calls } = mount({ configured: false })
  await screen.findByLabelText("WebDAV 目录地址")
  fill("WebDAV 目录地址", "https://dav.invalid/ledger/")
  fill("用户名", "webdav-user")
  fill("密码或应用专用密码", "webdav-password")
  await click("兼容 S3")
  expect(screen.queryByDisplayValue("webdav-user")).toBeNull()
  expect(screen.queryByDisplayValue("webdav-password")).toBeNull()
  fill("S3 服务根地址", "https://objects.invalid")
  fill("存储桶", "sky-bucket")
  fill("Access Key ID", "key")
  fill("Secret Access Key", "old-secret")
  fill("路径前缀（可选）", "prefix")
  expect(screen.queryByDisplayValue("old-secret")).toBeNull()
  fill("Access Key ID", "test-id")
  fill("Secret Access Key", "test-secret")
  await click("保存连接")
  await screen.findByText("连接设置已加密保存。")
  expect(calls[1].payload).toEqual({
    kind: "s3", endpoint: "https://objects.invalid", revision: "", bucket: "sky-bucket", region: "us-east-1",
    username: "test-id", secret: "test-secret", prefix: "prefix", allow_private_ip: false,
  })
  expect(document.body.innerHTML + JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain("test-secret")
  await click("立即上传")
  await screen.findByText(/已加密上传/)
  expect(calls.at(-1)?.payload).toEqual({ revision: "v2" })
})
