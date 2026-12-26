import { Capacitor } from "@capacitor/core"
import { syncNativeAppearance } from "./appearance"
import { hasLocalCore, isMygoSameOrigin } from "./bookSession"
import {
  api,
  connect,
  connectLocal,
  download,
  isOffline,
  onNetworkStateChange,
  onPairingUrl,
  onQuick,
  request,
  server,
  syncWidgetBundle,
  unlock,
} from "./bridge"
import { isDesktop, mygoPlatform } from "./desktopBridge"
import { saveDownload, saveExport } from "./fileExport"

export type PlatformKind = "desktop" | "ios" | "android" | "web"

export interface PlatformCapabilities {
  localCore: boolean
  biometricLock: boolean
  widgetSync: boolean
  quickShortcut: boolean
  paymentInbox: boolean
  nativeSaveFile: boolean
  titlebarOverlay: boolean
  customKeypadDefault: boolean
}

export interface PlatformBridge {
  readonly kind: PlatformKind
  readonly capabilities: PlatformCapabilities
  isDesktop: () => boolean
  isMobile: () => boolean
  isNative: () => boolean
  isLocalCoreMode: () => boolean
  api: typeof api
  request: typeof request
  download: typeof download
  saveDownload: typeof saveDownload
  saveExport: typeof saveExport
  unlock: typeof unlock
  syncWidgetBundle: typeof syncWidgetBundle
  syncAppearance: typeof syncNativeAppearance
  onQuick: typeof onQuick
  onPairingUrl: typeof onPairingUrl
  connect: typeof connect
  connectLocal: typeof connectLocal
  server: typeof server
  isOffline: typeof isOffline
  onNetworkStateChange: typeof onNetworkStateChange
}

function capacitorPlatform(): string {
  return Capacitor.getPlatform?.() ?? "web"
}

function isMygoMobile(): boolean {
  const p = mygoPlatform()
  return p === "ios" || p === "android"
}

function isDesktopRuntime(): boolean {
  return (isDesktop() || isMygoSameOrigin()) && !isMygoMobile()
}

function isMobileRuntime(): boolean {
  return Boolean(Capacitor.isNativePlatform?.()) || isMygoMobile()
}

export function getPlatformKind(): PlatformKind {
  const mp = mygoPlatform()
  if (mp === "ios" || mp === "android") return mp
  if (isDesktopRuntime()) return "desktop"
  if (isMobileRuntime()) {
    const p = capacitorPlatform()
    if (p === "ios") return "ios"
    if (p === "android") return "android"
  }
  return "web"
}

export function getPlatformCapabilities(): PlatformCapabilities {
  const desktop = isDesktopRuntime()
  const mobile = isMobileRuntime()
  const android = (Boolean(Capacitor.isNativePlatform?.()) && capacitorPlatform() === "android") || mygoPlatform() === "android"
  const native = desktop || mobile
  return {
    localCore: hasLocalCore(),
    biometricLock: mobile,
    widgetSync: native,
    quickShortcut: native,
    paymentInbox: android,
    nativeSaveFile: mobile,
    titlebarOverlay: desktop,
    customKeypadDefault: mobile,
  }
}

type SafeAreaInsets = { top?: number; right?: number; bottom?: number; left?: number }

export function initSafeAreaInsets(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => undefined
  if (!isMygoMobile() || typeof window.mygo?.call !== "function") return () => undefined
  const apply = () => {
    void window.mygo?.call("Mobile.SafeArea").then((res) => {
      const insets = (res ?? {}) as SafeAreaInsets
      const root = document.documentElement.style
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const val = Number(insets[side] ?? 0)
        if (Number.isFinite(val)) root.setProperty(`--safe-area-inset-${side}`, `${Math.max(0, Math.round(val))}px`)
      }
    }).catch(() => undefined)
  }
  apply()
  window.addEventListener("resize", apply)
  window.addEventListener("orientationchange", apply)
  return () => {
    window.removeEventListener("resize", apply)
    window.removeEventListener("orientationchange", apply)
  }
}

export const platform: PlatformBridge = {
  get kind() {
    return getPlatformKind()
  },
  get capabilities() {
    return getPlatformCapabilities()
  },
  isDesktop: isDesktopRuntime,
  isMobile: isMobileRuntime,
  isNative: () => isDesktopRuntime() || isMobileRuntime(),
  isLocalCoreMode: () => hasLocalCore() && !server(),
  api,
  request,
  download,
  saveDownload,
  saveExport,
  unlock,
  syncWidgetBundle,
  syncAppearance: syncNativeAppearance,
  onQuick,
  onPairingUrl,
  connect,
  connectLocal,
  server,
  isOffline,
  onNetworkStateChange,
}
