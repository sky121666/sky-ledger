import type { QueryClient } from "@tanstack/react-query"
import { invalidateDomainQueries } from "@/core"
import { LOCAL_SYNC_QUERY_KEY } from "@/features/settings/localSyncApi"
import { api } from "./bridge"

export interface LocalEventEnvelope { seq?: number; type: string; payload?: unknown; hint?: string }

interface MygoEventEmitter {
  on?: (event: string, fn: (payload: unknown) => void) => (() => void) | void
  off?: (event: string, fn: (payload: unknown) => void) => void
}

declare global {
  interface Window { __mygo_events__?: MygoEventEmitter }
}

export interface LocalEventsOptions {
  debounceMs?: number
  fetchEvents?: (sinceSeq: number) => Promise<unknown>
  invalidate?: (hint?: string, cache?: QueryClient) => unknown
}

function parseEnvelope(raw: unknown): LocalEventEnvelope | null {
  let value = raw
  if (typeof value === "string") {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!value || typeof value !== "object") return null
  const c = value as Record<string, unknown>
  if (typeof c.type !== "string" || !c.type) return null
  const seq = typeof c.seq === "number" && Number.isFinite(c.seq) ? c.seq : undefined
  return { seq, type: c.type, payload: c.payload, hint: typeof c.hint === "string" ? c.hint : undefined }
}

function extractHint(event: LocalEventEnvelope): string {
  if (event.hint) return event.hint
  const p = event.payload as { hint?: unknown; domain?: unknown } | null | undefined
  if (typeof p?.hint === "string" && p.hint) return p.hint
  if (typeof p?.domain === "string" && p.domain) return p.domain
  return "transactions"
}

export function subscribeLocalEvents(queryClient: QueryClient, options: LocalEventsOptions = {}): () => void {
  if (typeof window === "undefined") return () => undefined
  const debounceMs = options.debounceMs ?? 120
  const invalidate = options.invalidate ?? invalidateDomainQueries
  const fetchEvents = options.fetchEvents ?? ((since: number) => api(`local/events?since_seq=${since}`))

  let disposed = false
  let lastSeq = 0
  let catchupSupported = true
  let catchupInFlight = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  const pendingHints = new Set<string>()

  const scheduleInvalidate = (hint: string) => {
    pendingHints.add(hint)
    if (flushTimer !== undefined) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      if (disposed || pendingHints.size === 0) return
      const hints = [...pendingHints]
      pendingHints.clear()
      for (const h of hints) void invalidate(h, queryClient)
    }, debounceMs)
  }

  const handleRaw = (raw: unknown) => {
    if (disposed) return
    const event = parseEnvelope(raw)
    if (!event) return
    if (event.seq !== undefined) {
      if (event.seq <= lastSeq) return
      lastSeq = event.seq
    }
    if (event.type === "local-sync:status" && event.payload && typeof event.payload === "object") {
      queryClient.setQueryData(LOCAL_SYNC_QUERY_KEY, event.payload)
    } else if (event.type === "ledger:changed") {
      scheduleInvalidate(extractHint(event))
    }
  }

  const catchup = async () => {
    if (disposed || !catchupSupported || catchupInFlight) return
    catchupInFlight = true
    try {
      const res = await fetchEvents(lastSeq)
      if (disposed || !res) return
      const body = res as { events?: unknown[]; items?: unknown[]; latest_seq?: unknown }
      const list = Array.isArray(res) ? res : Array.isArray(body.events) ? body.events : Array.isArray(body.items) ? body.items : []
      for (const item of list) handleRaw(item)
      if (typeof body.latest_seq === "number" && Number.isFinite(body.latest_seq) && body.latest_seq > lastSeq) lastSeq = body.latest_seq
    } catch (err) {
      const status = (err as { httpStatus?: number } | null)?.httpStatus
      if (status === 404 || status === 405 || status === 501) catchupSupported = false
    } finally { catchupInFlight = false }
  }

  const unsubs: Array<() => void> = []
  const mygoOff = window.mygo?.on?.("ledger:event", handleRaw)
  if (typeof mygoOff === "function") unsubs.push(mygoOff)
  const emitter = window.__mygo_events__
  const busOff = emitter?.on?.("ledger:event", handleRaw)
  if (typeof busOff === "function") unsubs.push(busOff)
  else if (emitter?.off) unsubs.push(() => emitter.off?.("ledger:event", handleRaw))
  const onDom = (ev: Event) => handleRaw((ev as CustomEvent).detail)
  const onVisible = () => { if (document.visibilityState === "visible") void catchup() }
  window.addEventListener("ledger:event", onDom)
  document.addEventListener("visibilitychange", onVisible)
  return () => {
    disposed = true
    if (flushTimer !== undefined) clearTimeout(flushTimer)
    pendingHints.clear()
    window.removeEventListener("ledger:event", onDom)
    document.removeEventListener("visibilitychange", onVisible)
    for (const fn of unsubs) fn()
  }
}
