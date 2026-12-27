// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearSkippedVersion,
  fetchUpdateInfo,
  getSkippedVersion,
  getUpdateChannel,
  markSilentCheckDone,
  normalizeUpdate,
  setSkippedVersion,
  setUpdateChannel,
  shouldRunSilentCheck,
  SILENT_CHECK_INTERVAL_MS,
} from "./updateChecker"

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.mygo
})

describe("updateChecker preferences & silent throttle", () => {
  it("persists update channel with stable default", () => {
    expect(getUpdateChannel()).toBe("stable")
    setUpdateChannel("beta")
    expect(getUpdateChannel()).toBe("beta")
    setUpdateChannel("stable")
    expect(getUpdateChannel()).toBe("stable")
  })

  it("persists and clears skipped version", () => {
    expect(getSkippedVersion()).toBe("")
    setSkippedVersion(" 2.4.0 ")
    expect(getSkippedVersion()).toBe("2.4.0")
    clearSkippedVersion()
    expect(getSkippedVersion()).toBe("")
  })

  it("throttles silent checks to 12 hours", () => {
    const t0 = 1_700_000_000_000
    expect(shouldRunSilentCheck(t0)).toBe(true)
    markSilentCheckDone(t0)
    expect(shouldRunSilentCheck(t0 + SILENT_CHECK_INTERVAL_MS - 1000)).toBe(false)
    expect(shouldRunSilentCheck(t0 + SILENT_CHECK_INTERVAL_MS)).toBe(true)
  })
})

describe("normalizeUpdate & fetchUpdateInfo", () => {
  it("normalizes SystemUpdateStatus including channel, rollback, and assets", () => {
    const out = normalizeUpdate({
      current_version: "2.2.0",
      latest_version: "2.4.0-beta.1",
      has_update: true,
      release_url: "https://github.com/sky121666/sky-ledger/releases/tag/v2.4.0-beta.1",
      release_notes: "Beta notes",
      checked_at: "2026-12-27T00:00:00Z",
      published_at: "2026-12-26T12:00:00Z",
      enabled: true,
      channel: "beta",
      can_auto_update: false,
      rolled_back: true,
      assets: {
        android_apk: { name: "sky-ledger.apk", url: "https://example.com/app.apk", sha256: "abc123" },
      },
    })
    expect(out.currentVersion).toBe("2.2.0")
    expect(out.latestVersion).toBe("2.4.0-beta.1")
    expect(out.channel).toBe("beta")
    expect(out.rolledBack).toBe(true)
    expect(out.assets.android_apk?.sha256).toBe("abc123")
  })

  it("normalizes DesktopUpdateInfo with can_auto_update and fallback channel", () => {
    const out = normalizeUpdate(
      {
        current: "2.2.0",
        latest: "2.3.0",
        has_update: true,
        url: "https://example.com/rel",
        notes: "Desktop notes",
        can_auto_update: true,
        assets: { macos_dmg: { name: "app.dmg", url: "https://example.com/app.dmg" } },
      },
      "beta",
    )
    expect(out.latestVersion).toBe("2.3.0")
    expect(out.canAutoUpdate).toBe(true)
    expect(out.channel).toBe("beta")
    expect(out.assets.macos_dmg?.url).toBe("https://example.com/app.dmg")
  })

  it("routes Desktop to Desktop.CheckUpdate and Web/Mobile to /api/v1/system/update", async () => {
    const call = vi.fn(async () => ({
      current: "2.2.0",
      latest: "2.3.0",
      has_update: true,
      url: "https://example.com/rel",
      notes: "ok",
      can_auto_update: true,
    }))
    window.mygo = { platform: "darwin", call, on: vi.fn(() => () => undefined) }
    const desktopRes = await fetchUpdateInfo("stable", true)
    expect(call).toHaveBeenCalledWith("Desktop.CheckUpdate")
    expect(desktopRes.canAutoUpdate).toBe(true)

    delete window.mygo
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      Response.json({
        current_version: "2.2.0",
        latest_version: "2.4.0-beta.1",
        has_update: true,
        release_url: "https://example.com/beta",
        release_notes: "beta",
        checked_at: "2026-12-27T00:00:00Z",
        enabled: true,
        channel: "beta",
      }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const webRes = await fetchUpdateInfo("beta", true)
    expect(webRes.channel).toBe("beta")
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("system/update?channel=beta&force=1"))).toBe(true)
  })
})
