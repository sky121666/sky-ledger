// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"

function stubLocation(url: string) {
  const parsed = new URL(url)
  vi.stubGlobal("location", {
    href: parsed.href,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    host: parsed.host,
    origin: parsed.origin,
    reload: vi.fn(),
  })
}

async function loadModules() {
  vi.resetModules()
  const session = await import("./bookSession")
  const transport = await import("./bookTransport")
  const tokens = await import("./tokens")
  const { platform } = await import("./platformBridge")
  return { session, transport, tokens, platform }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
})

describe("MyGo 零端口同源模式", () => {
  it("mygo: 自定义协议下识别为 localCore，走相对路径与 Bearer + credentials: omit", async () => {
    stubLocation("mygo://app/")
    vi.stubGlobal("mygo", { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => undefined) })

    const { session, transport, tokens, platform } = await loadModules()
    expect(session.isMygoSameOrigin()).toBe(true)
    expect(session.hasLocalCore()).toBe(true)
    expect(session.apiOrigin()).toBe("")
    expect(session.serverReady()).toBe(true)
    expect(platform.kind).toBe("desktop")
    expect(platform.capabilities.localCore).toBe(true)
    expect(platform.isLocalCoreMode()).toBe(true)

    session.verifyPrincipal(1)
    tokens.setAuthToken("mygo-bearer-token")
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)

    const offline = vi.fn()
    await transport.send(1, offline, "accounts", "GET")

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/v1/accounts")
    expect(init.credentials).toBe("omit")
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer mygo-bearer-token")
    expect(offline).toHaveBeenCalledWith(false)
  })

  it("*.localhost 且存在 window.mygo 时识别为 localCore 并使用相对路径 + Bearer", async () => {
    stubLocation("https://sky.localhost/ledger")
    vi.stubGlobal("mygo", { platform: "windows", call: vi.fn(), on: vi.fn(() => () => undefined) })

    const { session, transport, tokens, platform } = await loadModules()
    expect(session.isMygoSameOrigin()).toBe(true)
    expect(session.apiOrigin()).toBe("")
    expect(session.serverReady()).toBe(true)
    expect(platform.capabilities.localCore).toBe(true)
    expect(platform.isLocalCoreMode()).toBe(true)

    session.verifyPrincipal(2)
    tokens.setAuthToken("win-localhost-token")
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    vi.stubGlobal("fetch", fetchMock)

    await transport.send(2, vi.fn(), "transactions", "GET")
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/v1/transactions")
    expect(init.credentials).toBe("omit")
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer win-localhost-token")
  })

  it("普通浏览器访问 *.localhost 且无 window.mygo 时保持 Web 同源 Cookie 模式", async () => {
    stubLocation("http://app.localhost:5173/")

    const { session, transport, platform } = await loadModules()
    expect(session.isMygoSameOrigin()).toBe(false)
    expect(session.hasLocalCore()).toBe(false)
    expect(platform.kind).toBe("web")
    expect(platform.capabilities.localCore).toBe(false)
    expect(platform.isLocalCoreMode()).toBe(false)

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ authenticated: true })))
    vi.stubGlobal("fetch", fetchMock)

    await transport.send(0, vi.fn(), "auth/status", "GET")
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/v1/auth/status")
    expect(init.credentials).toBe("same-origin")
    expect(new Headers(init.headers).get("Authorization")).toBeNull()
  })

  it("MyGo 同源下配置了远程服务器时优先访问远程并关闭 localCoreMode", async () => {
    stubLocation("mygo://app/")
    localStorage.setItem("server", "https://remote.example.com")
    vi.stubGlobal("mygo", { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => undefined) })

    const { session, transport, tokens, platform } = await loadModules()
    expect(session.isMygoSameOrigin()).toBe(true)
    expect(session.apiOrigin()).toBe("https://remote.example.com")
    expect(platform.isLocalCoreMode()).toBe(false)

    session.verifyPrincipal(3)
    tokens.setAuthToken("remote-token")
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    vi.stubGlobal("fetch", fetchMock)

    await transport.send(3, vi.fn(), "accounts", "GET")
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://remote.example.com/api/v1/accounts")
    expect(init.credentials).toBe("omit")
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer remote-token")
  })

  it("MyGo 零端口模式下 connectLocal 可清掉远程 server，probeServer 解析 schema_version", async () => {
    stubLocation("mygo://localhost/")
    localStorage.setItem("server", "https://remote.example.com")
    vi.stubGlobal("mygo", { platform: "darwin", call: vi.fn(async () => undefined), on: vi.fn(() => () => undefined) })
    vi.stubGlobal("__SKY_LOCAL_API__", "")

    vi.resetModules()
    const bridge = await import("./bridge")
    expect(bridge.hasLocalCore()).toBe(true)
    await bridge.connectLocal()
    expect(localStorage.getItem("server")).toBeNull()

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      status: "ok", version: "2.2.0", schema_version: 11, db_driver: "postgres", initialized: true,
    })))
    const info = await bridge.probeServer("https://remote.example.com")
    expect(info.schema_version).toBe(11)
    expect(info.version).toBe("2.2.0")
  })
})
