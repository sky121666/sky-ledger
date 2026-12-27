import { useCallback, useContext, useEffect, useState } from "react"
import { QueryClient, QueryClientContext, useQuery } from "@tanstack/react-query"
import type { AuthStatus, SystemUpdateStatus, UpdateAssets, UpdateChannel } from "@/types/core"
import { api } from "./bridge"
import { checkDesktopUpdate, setDesktopUpdateChannel, type DesktopUpdateInfo } from "./desktopBridge"
import { platform } from "./platformBridge"
import { APP_VERSION } from "./version"

export const SILENT_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000

const CHANNEL_KEY = "sky_update_channel"
const SKIPPED_KEY = "sky_update_skipped_version"
const LAST_CHECK_KEY = "sky_update_last_silent_check"
const PREFS_EVENT = "sky:update-prefs"
const fallbackQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

export interface NormalizedUpdate {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseUrl: string
  releaseNotes: string
  checkedAt: string
  publishedAt: string
  enabled: boolean
  error: string
  channel: UpdateChannel
  canAutoUpdate: boolean
  rolledBack: boolean
  assets: UpdateAssets
}

const readStorage = (key: string): string => {
  try { return typeof localStorage !== "undefined" ? (localStorage.getItem(key) ?? "") : "" } catch { return "" }
}

const writeStorage = (key: string, value: string | null): void => {
  try {
    if (typeof localStorage === "undefined") return
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch { /* ignore */ }
}

const emitPrefsChange = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PREFS_EVENT)) }
const isDesktopMygo = () => platform.isDesktop() && typeof window !== "undefined" && Boolean(window.mygo)

export const getUpdateChannel = (): UpdateChannel => (readStorage(CHANNEL_KEY) === "beta" ? "beta" : "stable")
export function setUpdateChannel(channel: UpdateChannel): void {
  writeStorage(CHANNEL_KEY, channel === "beta" ? "beta" : "stable")
  emitPrefsChange()
}

export const getSkippedVersion = (): string => readStorage(SKIPPED_KEY).trim()
export function setSkippedVersion(version: string): void {
  writeStorage(SKIPPED_KEY, version.trim() || null)
  emitPrefsChange()
}
export function clearSkippedVersion(): void {
  writeStorage(SKIPPED_KEY, null)
  emitPrefsChange()
}

export function shouldRunSilentCheck(now = Date.now()): boolean {
  const last = Number(readStorage(LAST_CHECK_KEY))
  return !Number.isFinite(last) || last <= 0 || now - last >= SILENT_CHECK_INTERVAL_MS
}
export const markSilentCheckDone = (now = Date.now()): void => writeStorage(LAST_CHECK_KEY, String(now))

export function formatVersionTag(raw?: string): string {
  if (!raw?.trim()) return "未知"
  const clean = raw.trim()
  return clean.startsWith("v") || clean.startsWith("V") ? clean : `v${clean}`
}

export function isUpdatePayloadPopulated(res: unknown): boolean {
  if (!res || typeof res !== "object") return false
  return ["latest_version", "current_version", "checked_at", "enabled", "has_update", "latest", "current", "error"].some(
    (k) => k in res,
  )
}

export function normalizeUpdate(
  res: DesktopUpdateInfo | SystemUpdateStatus,
  fallbackChannel: UpdateChannel = "stable",
): NormalizedUpdate {
  const channel: UpdateChannel = res.channel === "beta" ? "beta" : res.channel === "stable" ? "stable" : fallbackChannel
  if ("latest_version" in res || "enabled" in res || "release_url" in res) {
    const s = res as SystemUpdateStatus
    return {
      currentVersion: s.current_version?.trim() || APP_VERSION,
      latestVersion: s.latest_version?.trim() ?? "",
      hasUpdate: Boolean(s.has_update),
      releaseUrl: s.release_url?.trim() ?? "",
      releaseNotes: s.release_notes ?? "",
      checkedAt: s.checked_at ?? "",
      publishedAt: s.published_at ?? "",
      enabled: s.enabled !== false,
      error: s.error?.trim() ?? "",
      channel,
      canAutoUpdate: Boolean(s.can_auto_update),
      rolledBack: Boolean(s.rolled_back),
      assets: s.assets ?? {},
    }
  }
  const d = res as DesktopUpdateInfo
  return {
    currentVersion: d.current?.trim() || APP_VERSION,
    latestVersion: d.latest?.trim() ?? "",
    hasUpdate: Boolean(d.has_update),
    releaseUrl: d.url?.trim() ?? "",
    releaseNotes: d.notes ?? "",
    checkedAt: new Date().toISOString(),
    publishedAt: d.published_at ?? "",
    enabled: true,
    error: "",
    channel,
    canAutoUpdate: Boolean(d.can_auto_update),
    rolledBack: Boolean(d.rolled_back),
    assets: d.assets ?? {},
  }
}

export async function fetchUpdateInfo(
  channel: UpdateChannel = getUpdateChannel(),
  force = false,
): Promise<NormalizedUpdate> {
  if (isDesktopMygo()) return normalizeUpdate(await checkDesktopUpdate(), channel)
  const raw = (await api(`system/update?channel=${encodeURIComponent(channel)}&force=${force ? "1" : "0"}`)) as SystemUpdateStatus
  return normalizeUpdate(raw, channel)
}

export function useUpdateStatus(options?: { authenticated?: boolean }) {
  const contextClient = useContext(QueryClientContext)
  const queryClient = contextClient ?? fallbackQueryClient
  const [channel, setChannelState] = useState<UpdateChannel>(() => getUpdateChannel())
  const [skippedVersion, setSkippedState] = useState<string>(() => getSkippedVersion())
  const [manualChecking, setManualChecking] = useState(false)
  const [manualError, setManualError] = useState("")

  useEffect(() => {
    const sync = () => { setChannelState(getUpdateChannel()); setSkippedState(getSkippedVersion()) }
    window.addEventListener(PREFS_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => { window.removeEventListener(PREFS_EVENT, sync); window.removeEventListener("storage", sync) }
  }, [])

  const cachedAuth = contextClient?.getQueryData<AuthStatus>(["status"])?.authenticated
  const authenticated = options?.authenticated ?? Boolean(cachedAuth)
  const silentEnabled = Boolean(contextClient && authenticated && shouldRunSilentCheck())

  const query = useQuery<NormalizedUpdate | null>(
    {
      queryKey: ["system-update", channel],
      staleTime: SILENT_CHECK_INTERVAL_MS,
      enabled: silentEnabled,
      retry: false,
      queryFn: async () => {
        const raw = isDesktopMygo()
          ? await checkDesktopUpdate()
          : ((await api(`system/update?channel=${encodeURIComponent(channel)}&force=0`)) as SystemUpdateStatus)
        markSilentCheckDone()
        return isUpdatePayloadPopulated(raw) ? normalizeUpdate(raw, channel) : null
      },
    },
    queryClient,
  )

  const checkNow = useCallback(
    async (targetChannel: UpdateChannel = channel): Promise<NormalizedUpdate | null> => {
      setManualChecking(true)
      setManualError("")
      try {
        const res = await fetchUpdateInfo(targetChannel, true)
        markSilentCheckDone()
        queryClient.setQueryData(["system-update", targetChannel], res)
        return res
      } catch (err) {
        setManualError(err instanceof Error ? err.message : "检查更新失败，请稍后重试")
        return null
      } finally {
        setManualChecking(false)
      }
    },
    [channel, queryClient],
  )

  const setChannel = useCallback(
    async (next: UpdateChannel) => {
      setUpdateChannel(next)
      setChannelState(next)
      if (isDesktopMygo()) await setDesktopUpdateChannel(next).catch(() => undefined)
      await checkNow(next)
    },
    [checkNow],
  )

  const skipVersion = useCallback((version: string) => { setSkippedVersion(version); setSkippedState(version.trim()) }, [])
  const clearSkipped = useCallback(() => { clearSkippedVersion(); setSkippedState("") }, [])

  const data = query.data ?? undefined
  const hasVisibleUpdate = Boolean(data?.hasUpdate && data.latestVersion && data.latestVersion !== skippedVersion)
  const error = manualError || data?.error || (query.error instanceof Error ? query.error.message : "")

  return {
    data, channel, skippedVersion, hasVisibleUpdate,
    isChecking: manualChecking || query.isFetching,
    error, setChannel, skipVersion, clearSkipped, checkNow,
  }
}
