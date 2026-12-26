// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { client } from "@/core"
import { forgetPrincipal, verifyPrincipal } from "@/platform/bookSession"

const native = vi.hoisted(() => {
  localStorage.server = "https://mobile.invalid"
  localStorage.bio = "on"
  return {
    urlListeners: new Set<(event: { url: string }) => void>(),
    authenticateBiometric: vi.fn(async () => ({ authenticated: true })),
    syncWidgetBundle: vi.fn(async () => {}),
    setPendingNotificationScope: vi.fn(async () => {}),
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
  registerPlugin: (name: string) => name === "LedgerWidget" ? native : { setAppearance: async () => {} },
}))
vi.mock("@capacitor/app", () => ({
  App: {
    getLaunchUrl: async () => undefined,
    addListener: async (name: string, fn: (event: { url: string }) => void) => {
      if (name === "appUrlOpen") native.urlListeners.add(fn)
      return { remove: () => native.urlListeners.delete(fn) }
    },
  },
}))

import { App } from "@/AppRoutes"
import { onPairingUrl } from "@/platform/quickEntryBridge"

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true })
  document.dispatchEvent(new Event("visibilitychange"))
}

afterEach(() => {
  cleanup()
  client.clear()
  forgetPrincipal(true)
  native.urlListeners.clear()
  localStorage.removeItem("bio")
  localStorage.removeItem("sky_auth_v2")
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("移动端开启生物识别时，切后台再回前台重新触发锁屏", async () => {
  localStorage.bio = "on"
  verifyPrincipal(1, undefined, true)
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    authenticated: true, initialized: true,
    user: { id: 1, username: "u", display_name: "U", created_at: "" },
  })))
  render(
    <MemoryRouter><QueryClientProvider client={client}>
      <App Shell={() => <div>主界面</div>} />
    </QueryClientProvider></MemoryRouter>,
  )
  fireEvent.click(screen.getByRole("button", { name: "生物识别解锁" }))
  expect(await screen.findByText("主界面")).toBeTruthy()

  await act(async () => { setVisibility("hidden") })
  expect(screen.getByText("主界面")).toBeTruthy()
  await act(async () => { setVisibility("visible") })
  expect(await screen.findByRole("button", { name: "生物识别解锁" })).toBeTruthy()
})

it("未登录时不拦截 skyledger://pair 配对链接，已登录时才拦截", async () => {
  localStorage.bio = "off"
  forgetPrincipal(true)
  const received: string[] = []
  const stopPairing = onPairingUrl((url) => { received.push(url); return true })
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ authenticated: false, initialized: true })))
  const { unmount } = render(
    <MemoryRouter><QueryClientProvider client={client}>
      <App Shell={() => <div>主界面</div>} />
    </QueryClientProvider></MemoryRouter>,
  )
  await waitFor(() => expect(native.urlListeners.size).toBeGreaterThan(0))
  const emitUrl = (url: string) => act(async () => { native.urlListeners.forEach((fn) => fn({ url })) })
  await emitUrl("skyledger://pair?code=UNAUTH1")
  expect(received).toEqual(["skyledger://pair?code=UNAUTH1"])
  stopPairing?.()
  unmount()
  client.clear()

  verifyPrincipal(2, undefined, true)
  const receivedWhileSignedIn: string[] = []
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    authenticated: true, initialized: true,
    user: { id: 2, username: "u2", display_name: "U2", created_at: "" },
  })))
  render(
    <MemoryRouter><QueryClientProvider client={client}>
      <App Shell={() => <div>主界面</div>} />
    </QueryClientProvider></MemoryRouter>,
  )
  expect(await screen.findByText("主界面")).toBeTruthy()
  const stop2 = onPairingUrl((url) => { receivedWhileSignedIn.push(url); return true })
  await emitUrl("skyledger://pair?code=AUTH2")
  expect(receivedWhileSignedIn).toEqual([])
  stop2?.()
})
