import { useContext } from "react"
import { QueryClientContext, useQuery } from "@tanstack/react-query"
import { client } from "@/core"
import { api } from "@/platform/bridge"
import { platform } from "@/platform/platformBridge"

export type LocalSyncState = "unconfigured" | "synced" | "syncing" | "pending" | "conflict" | "error"

export interface LocalSyncStatus {
  enabled: boolean
  configured: boolean
  state: LocalSyncState
  remote_url: string
  book_id: string
  book_epoch: string
  last_pulled_seq: number
  last_pushed_seq: number
  pending_count: number
  conflict_count: number
  last_synced_at: string
  last_error: string
}

export interface LocalSyncConfigRequest {
  remote_url?: string
  token?: string
  pairing_link?: string
  book_id?: string
  enabled: boolean
}

export interface LocalSyncConflict {
  transaction_id?: number
  message: string
}

export interface LocalSyncRunResponse {
  status: LocalSyncStatus
  pushed: number
  pulled: number
  conflicts?: LocalSyncConflict[]
}

export const LOCAL_SYNC_QUERY_KEY = ["local-sync/status"] as const
export const LOCAL_SYNC_FALLBACK_POLL_MS = 30_000
export const LOCAL_SYNC_ACTIVE_POLL_MS = 5_000

export function isDesktopLocalMode(): boolean {
  return platform.isLocalCoreMode()
}

export function hasLocalSyncPush(): boolean {
  if (!isDesktopLocalMode() || typeof window === "undefined") return false
  return typeof window.mygo?.on === "function" || typeof window.__mygo_events__?.on === "function"
}

export function resolveLocalSyncRefetchInterval(status?: LocalSyncStatus | null): number | false {
  if (status?.state !== "syncing") return false
  return hasLocalSyncPush() ? LOCAL_SYNC_FALLBACK_POLL_MS : LOCAL_SYNC_ACTIVE_POLL_MS
}

function isStatusShape(value: unknown): value is LocalSyncStatus {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.enabled === "boolean" &&
    typeof candidate.configured === "boolean" &&
    typeof candidate.state === "string"
  )
}

export async function getLocalSyncStatus(): Promise<LocalSyncStatus | null> {
  try {
    const res = await api("local-sync/status")
    if (!isStatusShape(res)) return null
    if (!res.enabled && !res.configured && !isDesktopLocalMode()) return null
    return res
  } catch (err) {
    const status = (err as { httpStatus?: number } | null)?.httpStatus
    if (status === 404 || status === 405 || status === 501) return null
    if (!isDesktopLocalMode()) return null
    throw err
  }
}

export async function saveLocalSyncConfig(payload: LocalSyncConfigRequest): Promise<LocalSyncStatus> {
  return (await api("local-sync/config", "PUT", payload)) as LocalSyncStatus
}

export async function runLocalSync(): Promise<LocalSyncRunResponse> {
  return (await api("local-sync/run", "POST")) as LocalSyncRunResponse
}

export function useLocalSyncStatus() {
  const ctxClient = useContext(QueryClientContext)
  return useQuery<LocalSyncStatus | null>(
    {
      queryKey: LOCAL_SYNC_QUERY_KEY,
      queryFn: getLocalSyncStatus,
      enabled: Boolean(ctxClient) || isDesktopLocalMode(),
      retry: false,
      staleTime: 15_000,
      refetchInterval: (query) => resolveLocalSyncRefetchInterval(query.state.data),
    },
    ctxClient ?? client,
  )
}

export type LocalSyncTone = "neutral" | "accent" | "warn" | "danger"

export interface LocalSyncPresentation {
  label: string
  shortLabel: string
  tone: LocalSyncTone
}

export function getLocalSyncPresentation(status: LocalSyncStatus): LocalSyncPresentation {
  switch (status.state) {
    case "synced":
      return { label: "已同步", shortLabel: "已同步", tone: "accent" }
    case "syncing":
      return { label: "同步中", shortLabel: "同步中", tone: "warn" }
    case "pending": {
      const n = status.pending_count
      return {
        label: n > 0 ? `离线待同步 ${n} 条` : "离线待同步",
        shortLabel: n > 0 ? `待同步 ${n}` : "待同步",
        tone: "warn",
      }
    }
    case "conflict": {
      const n = status.conflict_count
      return {
        label: n > 0 ? `冲突需查看 (${n})` : "冲突需查看",
        shortLabel: n > 0 ? `冲突 ${n}` : "冲突需查看",
        tone: "danger",
      }
    }
    case "error":
      return { label: "同步异常", shortLabel: "同步异常", tone: "danger" }
    default:
      return { label: "未绑定云端", shortLabel: "未绑定", tone: "neutral" }
  }
}

export function formatSyncTime(iso?: string): string {
  if (!iso) return "尚未同步"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
