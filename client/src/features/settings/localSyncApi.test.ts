// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isDesktopLocalMode,
  LOCAL_SYNC_ACTIVE_POLL_MS,
  LOCAL_SYNC_FALLBACK_POLL_MS,
  resolveLocalSyncRefetchInterval,
  type LocalSyncStatus,
} from "./localSyncApi"

const syncingStatus: LocalSyncStatus = {
  enabled: true,
  configured: true,
  state: "syncing",
  remote_url: "https://cloud.example.com",
  book_id: "main",
  book_epoch: "epoch-1",
  last_pulled_seq: 1,
  last_pushed_seq: 1,
  pending_count: 0,
  conflict_count: 0,
  last_synced_at: "",
  last_error: "",
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.mygo
  delete window.__mygo_events__
  delete window.__SKY_LOCAL_API__
})

describe("localSyncApi 轮询降频与本地核心识别", () => {
  it("本地核心模式且存在 localEvents 推送通道时，syncing 态轮询降为 30_000ms 兜底", () => {
    window.mygo = { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => undefined) }
    window.__SKY_LOCAL_API__ = "http://127.0.0.1:43210"

    expect(isDesktopLocalMode()).toBe(true)
    expect(resolveLocalSyncRefetchInterval(syncingStatus)).toBe(LOCAL_SYNC_FALLBACK_POLL_MS)
    expect(resolveLocalSyncRefetchInterval({ ...syncingStatus, state: "synced" })).toBe(false)
    expect(resolveLocalSyncRefetchInterval(null)).toBe(false)
  })

  it("MyGo 零端口同源模式（无 __SKY_LOCAL_API__）识别为本地核心并降频为 30_000ms", () => {
    vi.stubGlobal("location", {
      protocol: "mygo:",
      hostname: "app",
      href: "mygo://app/",
      origin: "mygo://app",
      reload: vi.fn(),
    })
    window.mygo = { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => undefined) }

    expect(isDesktopLocalMode()).toBe(true)
    expect(resolveLocalSyncRefetchInterval(syncingStatus)).toBe(30_000)
  })

  it("非本地核心模式（Web）在 syncing 态保持 5_000ms 轮询", () => {
    expect(isDesktopLocalMode()).toBe(false)
    expect(resolveLocalSyncRefetchInterval(syncingStatus)).toBe(LOCAL_SYNC_ACTIVE_POLL_MS)
  })
})
