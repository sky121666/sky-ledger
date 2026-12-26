import type { QueryClient } from "@tanstack/react-query"
import { App } from "@capacitor/app"
import { invalidateDomainQueries } from "@/core"
import { bookScope, hasSessionMarker, mobile, principalId, server, sessionCurrent, sessionVersion } from "./bookSession"
import { api, getActiveSyncUser, isOffline } from "./bridge"
import { clearScopeSnapshots } from "./offlineStore"
import { isLocalLoopback, networkUnavailable } from "./offlineRoutes"
import { isReplacingLedger } from "./syncGate"

const CURSOR_PREFIX = "sky_delta_cursor_v1:"
const PULL_LIMIT = 200
const MAX_PULL_PAGES = 10
export const DELTA_RESUME_COOLDOWN_MS = 15_000

export interface DeltaSyncCursor {
  book_epoch: string
  last_seq: number
  updated_at: string
}

export interface SyncStatusResponse {
  book_epoch: string
  latest_seq: number
  server_time: string
}

export interface SyncChangeItem {
  seq: number
  entity_type: string
  entity_id: number
  client_key: string
  op: "upsert" | "delete"
  payload: unknown
  updated_at: string
  actor_device_id: string
}

export interface SyncPullResponse {
  book_epoch: string
  changes: SyncChangeItem[]
  next_seq: number
  has_more: boolean
}

export interface DeltaPullResult {
  status: "initialized" | "pulled" | "noop" | "reset" | "skipped"
  changes: number
  domains: string[]
  reason?: "unauthenticated" | "offline" | "unsupported" | "error" | "stale"
  cursor?: DeltaSyncCursor
}

const ENTITY_DOMAIN_MAP: Record<string, string> = {
  accounts: "accounts", categories: "categories", tags: "tags", transactions: "transactions",
  budgets: "budgets", recurring: "recurring", recurring_rules: "recurring",
  templates: "templates", rules: "rules", category_rules: "rules",
  goals: "goals", savings_goals: "goals",
  liabilities: "liabilities", lendings: "liabilities", card_settings: "liabilities",
  inventory: "inventory", inventory_items: "inventory",
  sharing: "sharing", share_plans: "sharing",
}

let inFlight: { scope: string; version: number; promise: Promise<DeltaPullResult> } | null = null
let lastPullAt = 0

const cursorKey = (scope: string) => CURSOR_PREFIX + scope
const skipped = (reason: DeltaPullResult["reason"]): DeltaPullResult => ({ status: "skipped", reason, changes: 0, domains: [] })

export function readDeltaCursor(scope: string): DeltaSyncCursor | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(cursorKey(scope)) || "null") as Partial<DeltaSyncCursor> | null
    if (!parsed || typeof parsed.book_epoch !== "string" || !parsed.book_epoch) return null
    if (typeof parsed.last_seq !== "number" || !Number.isSafeInteger(parsed.last_seq) || parsed.last_seq < 0) return null
    if (typeof parsed.updated_at !== "string") return null
    return { book_epoch: parsed.book_epoch, last_seq: parsed.last_seq, updated_at: parsed.updated_at }
  } catch {
    return null
  }
}

export function writeDeltaCursor(scope: string, cursor: DeltaSyncCursor): void {
  try { localStorage.setItem(cursorKey(scope), JSON.stringify(cursor)) } catch { /* 静默忽略存储受限 */ }
}

export function clearDeltaCursor(scope: string): void {
  try { localStorage.removeItem(cursorKey(scope)) } catch { /* 静默忽略存储受限 */ }
}

export function resetDeltaSyncState(): void {
  inFlight = null
  lastPullAt = 0
}

function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { httpStatus?: unknown } | null)?.httpStatus
  return typeof status === "number" ? status : undefined
}

function isResetRequiredError(err: unknown): boolean {
  if (httpStatusOf(err) !== 409) return false
  const code = (err as { errorCode?: unknown } | null)?.errorCode
  return typeof code !== "string" || !code || code === "reset_required"
}

function classifySkipError(err: unknown): "offline" | "unsupported" | "error" {
  if (err instanceof TypeError) return "offline"
  return httpStatusOf(err) === 404 ? "unsupported" : "error"
}

function mapChangedDomains(changes: SyncChangeItem[]): string[] {
  const domains = new Set<string>()
  for (const item of changes) {
    const raw = typeof item.entity_type === "string" ? item.entity_type.trim() : ""
    if (raw) domains.add(ENTITY_DOMAIN_MAP[raw] ?? raw)
  }
  return [...domains]
}

async function fetchSyncStatus(): Promise<SyncStatusResponse | null> {
  const res = (await api("sync/status")) as Partial<SyncStatusResponse> | null
  if (!res || typeof res.book_epoch !== "string" || !res.book_epoch) return null
  const latest = typeof res.latest_seq === "number" && Number.isSafeInteger(res.latest_seq) && res.latest_seq >= 0 ? res.latest_seq : 0
  return {
    book_epoch: res.book_epoch,
    latest_seq: latest,
    server_time: typeof res.server_time === "string" && res.server_time ? res.server_time : new Date().toISOString(),
  }
}

async function handleResetRequired(
  queryClient: QueryClient,
  scope: string,
  isCurrent: () => boolean,
): Promise<DeltaPullResult> {
  if (!isCurrent()) return skipped("stale")
  clearDeltaCursor(scope)
  await clearScopeSnapshots(scope).catch(() => undefined)
  try {
    const status = await fetchSyncStatus()
    if (!isCurrent()) return skipped("stale")
    const cursor = status ? { book_epoch: status.book_epoch, last_seq: status.latest_seq, updated_at: status.server_time } : undefined
    if (cursor) writeDeltaCursor(scope, cursor)
    lastPullAt = Date.now()
    await invalidateDomainQueries(undefined, queryClient)
    return { status: "reset", changes: 0, domains: ["*"], cursor }
  } catch {
    if (isCurrent()) await invalidateDomainQueries(undefined, queryClient).catch(() => undefined)
    return { status: "reset", changes: 0, domains: ["*"] }
  }
}

async function executePull(
  queryClient: QueryClient,
  user: number,
  scope: string,
  version: number,
): Promise<DeltaPullResult> {
  const isCurrent = () =>
    sessionCurrent() && sessionVersion() === version && getActiveSyncUser() === user && bookScope(server(), user) === scope

  const existing = readDeltaCursor(scope)
  if (!existing) {
    try {
      const status = await fetchSyncStatus()
      if (!isCurrent()) return skipped("stale")
      if (!status) return skipped("unsupported")
      const cursor: DeltaSyncCursor = { book_epoch: status.book_epoch, last_seq: status.latest_seq, updated_at: status.server_time }
      writeDeltaCursor(scope, cursor)
      lastPullAt = Date.now()
      return { status: "initialized", changes: 0, domains: [], cursor }
    } catch (err) {
      return skipped(classifySkipError(err))
    }
  }

  let sinceSeq = existing.last_seq
  let bookEpoch = existing.book_epoch
  const allChanges: SyncChangeItem[] = []

  try {
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      if (!isCurrent()) return skipped("stale")
      const params = new URLSearchParams({ since_seq: String(sinceSeq), limit: String(PULL_LIMIT), book_epoch: bookEpoch })
      const res = (await api("sync/pull?" + params.toString())) as Partial<SyncPullResponse> | null
      if (!isCurrent()) return skipped("stale")
      if (!res || !Array.isArray(res.changes)) return skipped("unsupported")
      if (typeof res.book_epoch === "string" && res.book_epoch) bookEpoch = res.book_epoch
      if (res.changes.length > 0) allChanges.push(...res.changes)
      const prevSeq = sinceSeq
      const nextSeq = typeof res.next_seq === "number" && Number.isSafeInteger(res.next_seq) && res.next_seq >= sinceSeq ? res.next_seq : sinceSeq
      sinceSeq = nextSeq
      if (!res.has_more || nextSeq <= prevSeq) break
    }
  } catch (err) {
    if (isResetRequiredError(err)) return handleResetRequired(queryClient, scope, isCurrent)
    return skipped(classifySkipError(err))
  }

  if (!isCurrent()) return skipped("stale")
  lastPullAt = Date.now()

  if (allChanges.length === 0) {
    if (sinceSeq !== existing.last_seq || bookEpoch !== existing.book_epoch) {
      writeDeltaCursor(scope, { book_epoch: bookEpoch, last_seq: sinceSeq, updated_at: new Date().toISOString() })
    }
    return { status: "noop", changes: 0, domains: [], cursor: readDeltaCursor(scope) ?? existing }
  }

  const domains = mapChangedDomains(allChanges)
  const nextCursor: DeltaSyncCursor = { book_epoch: bookEpoch, last_seq: sinceSeq, updated_at: new Date().toISOString() }
  await Promise.all(domains.map((domain) => invalidateDomainQueries(domain, queryClient)))
  if (!isCurrent()) return skipped("stale")
  writeDeltaCursor(scope, nextCursor)
  return { status: "pulled", changes: allChanges.length, domains, cursor: nextCursor }
}

export function pullSyncDelta(queryClient: QueryClient): Promise<DeltaPullResult> {
  const user = getActiveSyncUser()
  if (user <= 0 || !sessionCurrent() || isReplacingLedger() || (hasSessionMarker() && (!principalId() || user !== principalId()))) {
    return Promise.resolve(skipped("unauthenticated"))
  }
  if (networkUnavailable() || (!isLocalLoopback() && isOffline())) {
    return Promise.resolve(skipped("offline"))
  }
  const version = sessionVersion()
  const scope = bookScope(server(), user)
  if (inFlight && inFlight.scope === scope && inFlight.version === version) return inFlight.promise
  const currentRun = executePull(queryClient, user, scope, version).finally(() => {
    if (inFlight?.promise === currentRun) inFlight = null
  })
  inFlight = { scope, version, promise: currentRun }
  return currentRun
}

export function startDeltaSyncLoop(user: number, queryClient: QueryClient): () => void {
  const version = sessionVersion()
  let active = true
  const isCurrent = () =>
    active && user > 0 && sessionCurrent() && sessionVersion() === version && getActiveSyncUser() === user && !isReplacingLedger()

  const pullIfDue = () => {
    if (!isCurrent() || Date.now() - lastPullAt < DELTA_RESUME_COOLDOWN_MS) return
    void pullSyncDelta(queryClient)
  }

  const onVisible = () => {
    if (document.visibilityState === "visible") pullIfDue()
  }

  document.addEventListener("visibilitychange", onVisible)
  const appHandle = mobile
    ? App.addListener("appStateChange", ({ isActive }) => { if (isActive) pullIfDue() }).catch(() => undefined)
    : undefined

  return () => {
    active = false
    document.removeEventListener("visibilitychange", onVisible)
    void appHandle?.then((h) => h?.remove()).catch(() => undefined)
  }
}
