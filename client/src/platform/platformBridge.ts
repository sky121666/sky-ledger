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
import { isDesktop } from "./desktopBridge"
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

function isDesktopRuntime(): boolean {
  return isDesktop() || isMygoSameOrigin()
}

function isMobileRuntime(): boolean {
  return Boolean(Capacitor.isNativePlatform?.())
}

export function getPlatformKind(): PlatformKind {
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
  const android = mobile && capacitorPlatform() === "android"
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
