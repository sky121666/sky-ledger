import type { UpdateAssets, UpdateChannel } from "@/types/core"

declare global {
  interface Window {
    mygo?: {
      platform: string
      call: (method: string, ...args: unknown[]) => Promise<unknown>
      on: (event: string, fn: (payload: unknown) => void) => () => void
    }
    __SKY_LOCAL_API__?: string
  }
}

export type MygoPlatform = "ios" | "android" | "darwin" | "windows" | "linux" | ""

export interface DesktopUpdateInfo {
  current: string
  latest: string
  has_update: boolean
  url: string
  notes: string
  channel?: UpdateChannel
  published_at?: string
  can_auto_update?: boolean
  rolled_back?: boolean
  assets?: UpdateAssets
}

export interface DesktopUpdateProgress {
  stage: string
  percent: number
  downloaded?: number
  total?: number
  error?: string
}

export interface DesktopInstallUpdateResult {
  status?: "relaunching" | "manual" | "up_to_date" | string
  url?: string
}

export interface MobileInstallApkResult {
  status?: "installer_launched" | "permission_required" | string
  error?: string
}

const MYGO_PLATFORMS = new Set<MygoPlatform>(["ios", "android", "darwin", "windows", "linux"])

export function mygoPlatform(): MygoPlatform {
  if (typeof window === "undefined") return ""
  const raw = window.mygo?.platform?.trim().toLowerCase() ?? ""
  return MYGO_PLATFORMS.has(raw as MygoPlatform) ? (raw as MygoPlatform) : ""
}

export const isDesktop = () => typeof window !== "undefined" && Boolean(window.mygo)
export const desktopLocalApi = () => (typeof window !== "undefined" && window.__SKY_LOCAL_API__?.trim()) || ""
export const hasLocalLedger = () => isDesktop() && Boolean(desktopLocalApi())

export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo> {
  return (await window.mygo!.call("Desktop.CheckUpdate")) as DesktopUpdateInfo
}

export async function installDesktopUpdate(): Promise<DesktopInstallUpdateResult> {
  const res = await window.mygo!.call("Desktop.InstallUpdate")
  return (res && typeof res === "object" ? res : {}) as DesktopInstallUpdateResult
}

export async function setDesktopUpdateChannel(channel: UpdateChannel): Promise<void> {
  await window.mygo!.call("Desktop.SetUpdateChannel", channel)
}

export function onDesktopUpdateProgress(cb: (progress: DesktopUpdateProgress) => void): (() => void) | undefined {
  if (!isDesktop()) return
  return window.mygo!.on("ledger:update-progress", (payload) => {
    if (!payload || typeof payload !== "object") return
    const p = payload as Record<string, unknown>
    const rawPercent = Number(p.percent ?? 0)
    cb({
      stage: typeof p.stage === "string" ? p.stage : "downloading",
      percent: Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, rawPercent)) : 0,
      downloaded: typeof p.downloaded === "number" ? p.downloaded : undefined,
      total: typeof p.total === "number" ? p.total : undefined,
      error: typeof p.error === "string" ? p.error : undefined,
    })
  })
}

export async function installAndroidApk(url: string, sha256 = ""): Promise<MobileInstallApkResult> {
  const res = await window.mygo!.call("Mobile.InstallApk", url, sha256)
  return (res && typeof res === "object" ? res : {}) as MobileInstallApkResult
}

export async function openMobileExternalUrl(url: string): Promise<void> {
  await window.mygo!.call("Mobile.OpenExternalUrl", url)
}

export async function syncDesktopAppearance(
  mode: "system" | "light" | "dark", dark: boolean, theme: "stone" | "zinc",
): Promise<void> {
  await window.mygo!.call("Desktop.SetAppearance", mode, dark, theme)
}

export async function syncDesktopWidget(json: string): Promise<void> {
  await window.mygo!.call("Desktop.SyncWidgetBundle", json)
}

export function onDesktopQuick(fn: (mode: "quick" | "ai") => void): (() => void) | undefined {
  if (!isDesktop()) return
  return window.mygo!.on("ledger:quick-add", payload => fn(payload === "ai" ? "ai" : "quick"))
}
