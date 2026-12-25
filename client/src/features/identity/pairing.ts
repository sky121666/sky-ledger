import { client, monthISO } from "@/core"
import { applyThemeDom, prefetchPrimaryRoutes, writeBootAuth, writeBootPrefs, writeLastUsername } from "@/lib/bootCache"
import {
  clearAuthSnapshot,
  native,
  normalizeServerUrl,
  server,
  setActiveSyncUser,
  setAuthToken,
} from "@/platform/bridge"
import { assertSession, sessionVersion, verifyPrincipal } from "@/platform/bookSession"
import { clearSyncMemory } from "@/platform/syncQueue"
import type { AuthSession, AuthStatus, Preferences } from "@/types/api"

export interface ParsedPairingLink {
  server: string
  code: string
}

interface BarcodeDetection {
  rawValue?: string
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<BarcodeDetection[]>
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike

function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof globalThis === "undefined") return null
  const ctor = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector
  return typeof ctor === "function" ? (ctor as BarcodeDetectorCtor) : null
}

export function hasBarcodeScanner(): boolean {
  return Boolean(barcodeDetectorCtor() && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia)
}

export function parsePairingLink(raw: string): ParsedPairingLink {
  const value = raw.trim()
  const invalid = (msg = "请输入有效的 skyledger://pair 配对链接") => Error(msg)
  if (!value || /[\r\n\t]/.test(value)) throw invalid()
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw invalid()
  }
  if (url.protocol !== "skyledger:" || url.hostname.toLowerCase() !== "pair") throw invalid()
  if (url.username || url.password || url.hash || (url.pathname && url.pathname !== "/")) throw invalid()

  const rawServer = (url.searchParams.get("server") ?? "").trim()
  if (!/^https?:\/\//i.test(rawServer)) {
    throw invalid("配对链接中的服务器地址必须是 HTTP 或 HTTPS origin")
  }
  let parsedServer: URL
  try {
    parsedServer = new URL(rawServer)
  } catch {
    throw invalid("配对链接中的服务器地址无效")
  }
  if (
    !/^https?:$/.test(parsedServer.protocol) ||
    parsedServer.username ||
    parsedServer.password ||
    parsedServer.port === "0" ||
    parsedServer.search ||
    parsedServer.hash ||
    (parsedServer.pathname && parsedServer.pathname !== "/")
  ) {
    throw invalid("配对链接中的服务器地址必须是纯 HTTP 或 HTTPS origin")
  }
  const origin = normalizeServerUrl(parsedServer.origin)
  const code = (url.searchParams.get("code") ?? "").trim()
  if (!code || code.length < 8 || code.length > 128 || !/^[A-Za-z0-9_-]+$/.test(code)) {
    throw invalid("配对链接缺少有效的配对码")
  }
  return { server: origin, code }
}

export async function scanPairingQr(signal?: AbortSignal): Promise<string> {
  const Ctor = barcodeDetectorCtor()
  if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
    throw Error("当前设备不支持浏览器扫码，请直接粘贴配对链接")
  }
  const detector = new Ctor({ formats: ["qr_code"] })
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
  const video = document.createElement("video")
  video.setAttribute("playsinline", "true")
  video.muted = true
  video.srcObject = stream
  try {
    await video.play()
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (signal?.aborted) throw Object.assign(Error("已取消扫码"), { name: "AbortError" })
      const hits = await detector.detect(video)
      const raw = hits.find((item) => typeof item.rawValue === "string" && item.rawValue.trim())?.rawValue?.trim()
      if (raw) return raw
      await new Promise<void>((resolve) => setTimeout(resolve, 250))
    }
    throw Error("未识别到二维码，请重试或手动粘贴配对链接")
  } finally {
    video.pause()
    video.srcObject = null
    for (const track of stream.getTracks()) track.stop()
  }
}

function saveServerOrigin(origin: string) {
  try {
    localStorage.setItem("server", origin)
  } catch {
    /* ignore storage errors */
  }
}

function stageRemoteNativeSession(origin: string, session: AuthSession) {
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")
  clearAuthSnapshot()
  saveServerOrigin(origin)
  localStorage.setItem(
    `sky_book_session_v1:${origin}`,
    JSON.stringify({ id: session.user.id, member: false, nonce }),
  )
  localStorage.setItem(`sky_native_token_v3:${origin}:owner:${session.user.id}`, session.token)
  localStorage.removeItem("sky_auth_v2")
  localStorage.removeItem("sky_prefs_v2")
  writeLastUsername(session.user.username)
}

function writeDomTheme(p: Preferences) {
  writeBootPrefs(p)
  const sysDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches
  applyThemeDom({
    theme: p.theme,
    accent: p.accent,
    mode: p.color_mode,
    dark: p.color_mode === "system" ? sysDark : p.color_mode === "dark",
    title: p.brand_title,
  })
}

export async function submitPairingLogin(rawLink: string, onVerified?: () => void): Promise<AuthSession> {
  const { server: targetOrigin, code } = parsePairingLink(rawLink)
  const sameWebOrigin = typeof window !== "undefined" && targetOrigin === window.location.origin
  const res = await fetch(`${targetOrigin}/api/v1/auth/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: native || !sameWebOrigin ? "omit" : "same-origin",
    cache: "no-store",
    body: JSON.stringify({ code }),
  })
  const payload = await res.json().catch(() => null)
  if (!res.ok) {
    const message = payload?.error?.message || `配对失败 ${res.status}`
    throw Object.assign(Error(message), { httpStatus: res.status })
  }
  const result = payload as AuthSession
  if (!result?.token || !result?.user?.id) throw Error("服务器未返回有效的登录凭据")

  if (native && targetOrigin !== server()) {
    stageRemoteNativeSession(targetOrigin, result)
    onVerified?.()
    location.reload()
    return result
  }

  saveServerOrigin(targetOrigin)
  verifyPrincipal(result.user.id, undefined, true)
  if (native) setAuthToken(result.token)
  setActiveSyncUser(result.user.id)
  clearSyncMemory()
  writeLastUsername(result.user.username)

  const version = sessionVersion()
  await client.cancelQueries()
  client.removeQueries({ predicate: (q) => q.queryKey[0] !== "status" })
  assertSession(version)
  onVerified?.()

  const ym = monthISO()
  const authHeader = native || !sameWebOrigin ? { Authorization: `Bearer ${result.token}` } : undefined
  const readJson = async <T,>(path: string): Promise<T | null> => {
    const r = await fetch(`${targetOrigin}/api/v1/${path}`, {
      headers: authHeader,
      credentials: native || !sameWebOrigin ? "omit" : "same-origin",
      cache: "no-store",
    })
    return r.ok ? ((await r.json()) as T) : null
  }
  const [prefRes, statusRes] = await Promise.allSettled([
    readJson<Preferences>("auth/preferences"),
    readJson<AuthStatus>("auth/status"),
  ])
  assertSession(version)
  const prevStatus = statusRes.status === "fulfilled" && statusRes.value
    ? statusRes.value
    : client.getQueryData<AuthStatus>(["status"])
  const nextStatus: AuthStatus = {
    initialized: true,
    authenticated: true,
    user: result.user,
    ...(prevStatus?.db_driver ? { db_driver: prevStatus.db_driver } : {}),
    ...(typeof prevStatus?.encryption_enabled === "boolean" ? { encryption_enabled: prevStatus.encryption_enabled } : {}),
  }
  if (prefRes.status === "fulfilled" && prefRes.value) writeDomTheme(prefRes.value)
  writeBootAuth(nextStatus)
  client.setQueryData(["status"], nextStatus)
  if (sameWebOrigin) prefetchPrimaryRoutes(client, ym)
  return result
}
