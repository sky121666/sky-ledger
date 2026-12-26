import { App } from "@capacitor/app"
import { isDesktop, onDesktopQuick } from "./desktopBridge"
import { mobile } from "./bookSession"

export function parseQuickUrl(url: string): "quick" | "ai" | null {
  const trimmed = url.trim()
  if (!trimmed || trimmed.includes("?") || trimmed.includes("#")) return null
  try {
    const parsed = new URL(trimmed)
    if (
      parsed.protocol !== "skyledger:"
      || parsed.username !== ""
      || parsed.password !== ""
      || parsed.port !== ""
      || parsed.search !== ""
      || parsed.hash !== ""
      || (parsed.pathname !== "" && parsed.pathname !== "/")
    ) return null
    const host = parsed.host.toLowerCase()
    if (host === "quick-add") return "quick"
    if (host === "ai-quick-entry") return "ai"
    return null
  } catch {
    return null
  }
}

export function isQuickUrl(url: string) {
  return parseQuickUrl(url) !== null
}

export function parsePairingUrl(url: string): string | null {
  const trimmed = url.trim()
  if (!trimmed.toLowerCase().startsWith("skyledger://pair?")) return null
  return trimmed
}

type QuickListener = (mode: "quick" | "ai") => void
type PairingListener = (url: string) => boolean | void

const quickListeners = new Set<QuickListener>()
const pairingListeners = new Set<PairingListener>()
let stopNative: (() => void) | null = null
let receivedLive = false
let lastConsumedPairingUrl = ""
let pendingPairingUrl = ""

function deliverPairing(url: string) {
  if (url === lastConsumedPairingUrl) return
  for (const listener of [...pairingListeners]) {
    if (listener(url) !== false) {
      lastConsumedPairingUrl = url
      pendingPairingUrl = ""
      return
    }
  }
  pendingPairingUrl = url
}

function handleUrl(event?: { url: string }, fromLive = false) {
  const raw = event?.url
  if (!raw) return
  const mode = parseQuickUrl(raw)
  if (mode) {
    if (fromLive) receivedLive = true
    for (const listener of [...quickListeners]) listener(mode)
    return
  }
  const pairing = parsePairingUrl(raw)
  if (pairing) {
    if (fromLive) receivedLive = true
    deliverPairing(pairing)
  }
}

function ensureNativeBridge() {
  if (!mobile || stopNative) return
  let active = true
  receivedLive = false
  const handlePromise = App.addListener("appUrlOpen", (event) => {
    if (active) handleUrl(event, true)
  }).catch(() => undefined)
  // iOS 会保留最近一次 URL。已收到实时事件时，迟到的启动结果不能再打开抽屉。
  void App.getLaunchUrl()
    .then((event) => { if (active && !receivedLive) handleUrl(event, false) })
    .catch(() => undefined)
  stopNative = () => {
    active = false
    stopNative = null
    receivedLive = false
    pendingPairingUrl = ""
    lastConsumedPairingUrl = ""
    void handlePromise.then((handle) => handle?.remove())
  }
}

function releaseNativeBridgeIfIdle() {
  if (quickListeners.size === 0 && pairingListeners.size === 0 && stopNative) {
    stopNative()
  }
}

export function onQuick(fn: QuickListener) {
  if (mobile) {
    quickListeners.add(fn)
    ensureNativeBridge()
    return () => {
      quickListeners.delete(fn)
      releaseNativeBridgeIfIdle()
    }
  }
  if (!isDesktop()) return
  return onDesktopQuick(fn)
}

export function onPairingUrl(fn: PairingListener) {
  if (!mobile) return
  pairingListeners.add(fn)
  ensureNativeBridge()
  if (pendingPairingUrl) deliverPairing(pendingPairingUrl)
  return () => {
    pairingListeners.delete(fn)
    releaseNativeBridgeIfIdle()
  }
}
