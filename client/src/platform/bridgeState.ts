import { buildScope } from "./offlineStore"
import { isLocalGoRuntime } from "./offlineRoutes"
import { server } from "./bookSession"

let activeUserId = 0
let offlineState = false
const networkListeners = new Set<() => void>()
let snapshotOverlay: ((path: string, data: unknown) => unknown) | null = null

export function setActiveSyncUser(userId: number): void {
  activeUserId = userId > 0 ? userId : 0
}

export function getActiveSyncUser(): number {
  return activeUserId
}

export function setSnapshotOverlay(fn: ((path: string, data: unknown) => unknown) | null): void {
  snapshotOverlay = fn
}

export function applySnapshotOverlay(path: string, data: unknown): unknown {
  if (isLocalGoRuntime()) return data
  return snapshotOverlay ? snapshotOverlay(path, data) : data
}

export function isOffline(): boolean {
  return isLocalGoRuntime() ? false : offlineState
}

export function setOfflineState(next: boolean): void {
  const effective = isLocalGoRuntime() ? false : next
  if (offlineState === effective) return
  offlineState = effective
  networkListeners.forEach((fn) => fn())
}

export function onNetworkStateChange(fn: () => void): () => void {
  networkListeners.add(fn)
  return () => networkListeners.delete(fn)
}

export function scopeForPath(path: string): string {
  return buildScope(server(), path.startsWith("auth/status") ? "auth" : activeUserId)
}
