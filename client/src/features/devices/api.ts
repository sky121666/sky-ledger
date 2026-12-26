import { normalizeServerUrl, request, server } from "@/platform/bridge"

export interface Device {
  id: number
  device_name: string
  platform: string
  is_current: boolean
  created_at: string
  last_active_at: string
  last_sync_at: string | null
  expires_at: string
}

export interface PairingCode {
  code: string
  expires_at: string
}

export const devicesKey = ["auth/devices"] as const

// Avoid offline snapshots. A stale list could identify a previous login as current.
export async function listDevices(): Promise<Device[]> {
  const res = await request("auth/devices")
  const data = (await res.json()) as { items: Device[] }
  return data.items
}

export async function revoke(target: Device | "others"): Promise<number> {
  if (target === "others") {
    const res = await request("auth/devices/logout-others", "POST")
    return ((await res.json()) as { revoked: number }).revoked
  }
  if (target.is_current) throw Error("请在账号设置中退出当前设备")
  await request(`auth/devices/${target.id}`, "DELETE")
  return 1
}

export async function createPairingCode(): Promise<PairingCode> {
  const res = await request("auth/pairing-codes", "POST")
  return (await res.json()) as PairingCode
}

export function pairingServerOrigin(): string {
  return server() || window.location.origin
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase()
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "0.0.0.0"
  } catch {
    return false
  }
}

export function parseCustomPairingOrigin(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const normalized = normalizeServerUrl(trimmed)
    const parsed = new URL(normalized)
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return null
    return parsed.origin
  } catch {
    return null
  }
}

export function buildPairingUrl(origin: string, code: string): string {
  return `skyledger://pair?server=${encodeURIComponent(origin)}&code=${encodeURIComponent(code)}`
}
