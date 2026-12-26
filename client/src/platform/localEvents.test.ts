// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LOCAL_SYNC_QUERY_KEY, type LocalSyncStatus } from "@/features/settings/localSyncApi"
import { subscribeLocalEvents } from "./localEvents"

const sampleStatus: LocalSyncStatus = {
  enabled: true,
  configured: true,
  state: "synced",
  remote_url: "https://sync.example.com",
  book_id: "main",
  book_epoch: "epoch-1",
  last_pulled_seq: 12,
  last_pushed_seq: 12,
  pending_count: 0,
  conflict_count: 0,
  last_synced_at: "2026-10-12T10:00:00Z",
  last_error: "",
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.mygo
  delete window.__mygo_events__
})

describe("localEvents", () => {
  it("收到 local-sync:status 直接写入 LOCAL_SYNC_QUERY_KEY，收到 ledger:changed 经 120ms 防抖微批失效", () => {
    vi.useFakeTimers()
    const qc = new QueryClient()
    const invalidate = vi.fn()
    const stop = subscribeLocalEvents(qc, { invalidate })

    window.dispatchEvent(new CustomEvent("ledger:event", {
      detail: { seq: 1, type: "local-sync:status", payload: sampleStatus },
    }))
    expect(qc.getQueryData(LOCAL_SYNC_QUERY_KEY)).toEqual(sampleStatus)

    window.dispatchEvent(new CustomEvent("ledger:event", {
      detail: { seq: 2, type: "ledger:changed", payload: { hint: "transactions" } },
    }))
    window.dispatchEvent(new CustomEvent("ledger:event", {
      detail: { seq: 3, type: "ledger:changed", payload: { hint: "transactions" } },
    }))
    expect(invalidate).not.toHaveBeenCalled()

    vi.advanceTimersByTime(119)
    expect(invalidate).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(invalidate).toHaveBeenCalledWith("transactions", qc)

    stop()
  })

  it("兼容 window.mygo.on 与 window.__mygo_events__ 并按 seq 去重", () => {
    vi.useFakeTimers()
    const qc = new QueryClient()
    const invalidate = vi.fn()
    let mygoListener: ((payload: unknown) => void) | undefined
    let busListener: ((payload: unknown) => void) | undefined
    const offMygo = vi.fn()
    const offBus = vi.fn()

    window.mygo = {
      platform: "darwin",
      call: vi.fn(),
      on: vi.fn((_ev, fn) => { mygoListener = fn; return offMygo }),
    }
    window.__mygo_events__ = {
      on: vi.fn((_ev, fn) => { busListener = fn; return offBus }),
    }

    const stop = subscribeLocalEvents(qc, { invalidate })
    mygoListener?.({ seq: 5, type: "ledger:changed", hint: "budgets" })
    // 相同或更旧 seq 应被忽略
    busListener?.({ seq: 5, type: "ledger:changed", hint: "transactions" })
    busListener?.({ seq: 4, type: "ledger:changed", hint: "accounts" })

    vi.advanceTimersByTime(120)
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(invalidate).toHaveBeenCalledWith("budgets", qc)

    stop()
    expect(offMygo).toHaveBeenCalledTimes(1)
    expect(offBus).toHaveBeenCalledTimes(1)
  })

  it("切前台唤醒时拉取 since_seq 补差事件，后端 404 时静默降级不再重复请求", async () => {
    const qc = new QueryClient()
    const invalidate = vi.fn()
    const fetchEvents = vi.fn()
      .mockResolvedValueOnce({
        latest_seq: 9,
        events: [{ seq: 8, type: "local-sync:status", payload: sampleStatus }],
      })
      .mockRejectedValueOnce(Object.assign(new Error("Not Found"), { httpStatus: 404 }))

    const stop = subscribeLocalEvents(qc, { invalidate, fetchEvents })
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })

    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() => expect(fetchEvents).toHaveBeenCalledTimes(1))
    expect(fetchEvents).toHaveBeenNthCalledWith(1, 0)
    expect(qc.getQueryData(LOCAL_SYNC_QUERY_KEY)).toEqual(sampleStatus)

    // 第二次切前台携带 since_seq=9，收到 404 后静默降级
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() => expect(fetchEvents).toHaveBeenCalledTimes(2))
    expect(fetchEvents).toHaveBeenNthCalledWith(2, 9)

    // 第三次切前台不再重复请求已 404 的端点
    document.dispatchEvent(new Event("visibilitychange"))
    await Promise.resolve()
    expect(fetchEvents).toHaveBeenCalledTimes(2)

    stop()
  })
})
