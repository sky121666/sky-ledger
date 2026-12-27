import { onlineManager } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { readHideOverride, writeHideOverride } from "@/lib/bootCache"
import { hapticTap } from "@/lib/haptics"
import { isLocalLoopback, networkUnavailable, shouldCacheGet } from "./offlineRoutes"

const state = vi.hoisted(() => ({
  member: false, user: 1, server: "", origin: "", native: true,
  haptic: vi.fn(async () => undefined),
}))
vi.mock("./bookSession", () => ({
  server: () => state.server, apiOrigin: () => state.origin,
  hasLocalCore: () => false,
  isBookMember: () => state.member, principalId: () => state.user,
  hasSessionMarker: () => true, sessionCurrent: () => true,
  bookScope: (host: string, user: number) => host + ":" + user,
}))
vi.mock("./bridge", () => ({ api: vi.fn() }))
vi.mock("./appearance", () => ({ syncNativeAppearance: vi.fn() }))
vi.mock("./ledgerNative", () => ({ ledgerPlugin: { haptic: state.haptic } }))
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => state.native } }))

const initialOnline = onlineManager.isOnline()
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  onlineManager.setOnline(initialOnline)
  Object.assign(state, { member: false, user: 1, server: "", origin: "", native: true })
})

it("persists the owner override across reloads and isolates users and members", async () => {
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  })
  expect(readHideOverride()).toBe(false)
  writeHideOverride(true)
  vi.resetModules()
  const reloaded = await import("@/lib/bootCache")
  expect(reloaded.readHideOverride()).toBe(true)
  state.user = 2
  expect(readHideOverride()).toBe(false)
  state.user = 1
  state.member = true
  expect(readHideOverride()).toBe(false)
  writeHideOverride(false)
  expect(shouldCacheGet("liabilities/lendings")).toBe(false)
  state.member = false
  expect(readHideOverride()).toBe(true)
  writeHideOverride(false)
  expect(reloaded.readHideOverride()).toBe(false)
  expect(shouldCacheGet("liabilities/lendings?page=1")).toBe(true)
})

it("ignores external offline signals only for a local ledger", () => {
  onlineManager.setOnline(false)
  vi.stubGlobal("navigator", { onLine: false })
  expect(networkUnavailable()).toBe(true)
  state.origin = "http://127.0.0.1:32100"
  expect(isLocalLoopback()).toBe(true)
  expect(networkUnavailable()).toBe(false)
  state.server = state.origin
  expect(isLocalLoopback()).toBe(false)
  expect(networkUnavailable()).toBe(true)
})

it("routes native taps through the plugin and respects reduced motion", () => {
  const vibrate = vi.fn()
  vi.stubGlobal("navigator", { vibrate })
  let reduced = false
  vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: reduced && q === "(prefers-reduced-motion: reduce)" }) })
  hapticTap()
  hapticTap("medium")
  hapticTap("success")
  reduced = true
  hapticTap()
  expect(state.haptic.mock.calls).toEqual([[{ style: "light" }], [{ style: "medium" }], [{ style: "success" }]])
  expect(vibrate).not.toHaveBeenCalled()
  state.native = false
  hapticTap()
  expect(vibrate).not.toHaveBeenCalled()
  reduced = false
  hapticTap()
  expect(vibrate).toHaveBeenCalledWith(8)
})
