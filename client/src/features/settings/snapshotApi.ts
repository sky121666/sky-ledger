import { api } from "@/platform/bridge"

export interface LocalSnapshotItem {
  id: string
  reason: string
  size_bytes: number
  created_at: string
}

export interface LocalSnapshotListResponse {
  supported: boolean
  items: LocalSnapshotItem[]
}

export interface RestoreSnapshotResponse {
  ok: boolean
  restored: LocalSnapshotItem
  safety_snapshot: LocalSnapshotItem
}

export const LOCAL_SNAPSHOTS_KEY = ["ops", "snapshots"] as const

export function fetchLocalSnapshots(): Promise<LocalSnapshotListResponse> {
  return api("ops/snapshots") as Promise<LocalSnapshotListResponse>
}

export function createLocalSnapshot(reason = "manual"): Promise<LocalSnapshotItem> {
  return api("ops/snapshots", "POST", { reason }) as Promise<LocalSnapshotItem>
}

export function restoreLocalSnapshot(id: string): Promise<RestoreSnapshotResponse> {
  return api(`ops/snapshots/${encodeURIComponent(id)}/restore`, "POST", {}) as Promise<RestoreSnapshotResponse>
}

export function deleteLocalSnapshot(id: string): Promise<{ ok: boolean }> {
  return api(`ops/snapshots/${encodeURIComponent(id)}`, "DELETE") as Promise<{ ok: boolean }>
}

export function snapshotReasonLabel(reason: string): string {
  switch (reason) {
    case "manual":
      return "手动快照"
    case "pre-restore":
      return "回滚前保护"
    case "before-import":
    case "before_import":
      return "导入前"
    case "auto":
      return "自动快照"
    default:
      return reason
  }
}

export function formatSnapshotSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatSnapshotTime(iso: string): string {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`
}
