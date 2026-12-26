import { client, defaultPreferences, monthISO } from "@/core"
import {
  applyThemeDom,
  clearBootSession,
  prefetchPrimaryRoutes,
  readBootPrefs,
  readLastUsername,
  writeBootAuth,
  writeBootPrefs,
  writeLastUsername,
} from "@/lib/bootCache"
import { api, clearAuthSnapshot, clearAuthToken, connect, connectLocal, server, setActiveSyncUser, syncWidgetBundle } from "@/platform/bridge"
import type { AuthSession, AuthStatus, Preferences } from "@/types/api"
import { resetSessionDisplay } from "@/features/books"
import { checkQueue } from "@/platform/ledgerGuard"
import { clearSyncMemory, withLedgerReplacement } from "@/platform/syncQueue"
import { isPrimaryBook, principalId, sessionVersion, assertSession } from "@/platform/bookSession"
import { clearProgress } from "./setupProgress"

export { hasLocalCore, hasLocalLedger, normalizeServerUrl, probeServer } from "@/platform/bridge"
export { readLastUsername, writeLastUsername }

const SETUP_STEP_KEY = "sky_setup_step:" + server()
const NEEDS_ACCOUNT_KEY = "sky_setup_needs_account:" + server()
const LEGACY_SETUP_STEP_KEY = "sky_setup_step" + server()
const LEGACY_NEEDS_ACCOUNT_KEY = "sky_setup_needs_account" + server()
export type SetupStep = "starter" | "done" | null

function readStorage(key: string, legacyKey: string): string | null {
  try {
    if (typeof localStorage !== "undefined") {
      const v = localStorage.getItem(key)
      if (v !== null) return v
    }
  } catch { /* ignore storage errors */ }
  try {
    if (typeof sessionStorage !== "undefined") return sessionStorage.getItem(legacyKey)
  } catch { /* ignore storage errors */ }
  return null
}

export function readSetupStep(): SetupStep {
  if (!isPrimaryBook()) return null
  const v = readStorage(SETUP_STEP_KEY, LEGACY_SETUP_STEP_KEY)
  return v === "starter" || v === "done" ? v : null
}

export function writeSetupStep(step: SetupStep): void {
  if (step === null) clearProgress()
  try {
    if (typeof localStorage !== "undefined") {
      if (step !== "done") localStorage.removeItem(NEEDS_ACCOUNT_KEY)
      if (step) localStorage.setItem(SETUP_STEP_KEY, step)
      else localStorage.removeItem(SETUP_STEP_KEY)
    }
  } catch { /* ignore storage errors */ }
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(LEGACY_SETUP_STEP_KEY)
      if (step !== "done") sessionStorage.removeItem(LEGACY_NEEDS_ACCOUNT_KEY)
    }
  } catch { /* ignore storage errors */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("sky-setup-step"))
}

export function readNeedsAccount(): boolean {
  return readStorage(NEEDS_ACCOUNT_KEY, LEGACY_NEEDS_ACCOUNT_KEY) === "1"
}

export function writeNeedsAccount(value: boolean) {
  try {
    if (typeof localStorage !== "undefined") {
      if (value) localStorage.setItem(NEEDS_ACCOUNT_KEY, "1")
      else localStorage.removeItem(NEEDS_ACCOUNT_KEY)
    }
  } catch {
    // The optional completion hint must never block skipping setup.
  }
}

export function readBrandTitle(): string {
  return readBootPrefs()?.brand_title ?? defaultPreferences.brand_title
}

export function getPasswordStrength(pwd: string): { level: 0 | 1 | 2 | 3; label: string } {
  if (!pwd) return { level: 0, label: "至少 6 位" }
  if (pwd.length < 6) return { level: 1, label: "偏短" }
  const classes =
    Number(/[a-z]/.test(pwd)) +
    Number(/[A-Z]/.test(pwd)) +
    Number(/\d/.test(pwd)) +
    Number(/[^A-Za-z0-9]/.test(pwd))
  return pwd.length >= 10 && classes >= 2
    ? { level: 3, label: "高强度" }
    : { level: 2, label: "可用" }
}

export function writeAppearancePatch(
  patch: Partial<Pick<Preferences, "theme" | "accent" | "color_mode">>,
): void {
  writeBootPrefs({
    ...(readBootPrefs() ?? defaultPreferences),
    ...patch,
  })
}

export function writeColorMode(dark: boolean): void {
  writeAppearancePatch({ color_mode: dark ? "dark" : "light" })
}

export function getSavedServer() {
  return server()
}

export function databaseLabel(driver?: AuthStatus["db_driver"]) {
  if (driver === "postgres") return "PostgreSQL"
  if (driver === "sqlite") return "SQLite"
}

function publicEnvironment(status?: AuthStatus) {
  return {
    ...(databaseLabel(status?.db_driver) ? { db_driver: status?.db_driver } : {}),
    ...(typeof status?.encryption_enabled === "boolean" ? { encryption_enabled: status.encryption_enabled } : {}),
  }
}

function environment(status?: AuthStatus) {
  return {
    ...publicEnvironment(status),
    ...(typeof status?.version === "string" ? { version: status.version } : {}),
    ...(typeof status?.schema_version === "number" ? { schema_version: status.schema_version } : {}),
    ...(typeof status?.jwt_secret_persistent === "boolean" ? { jwt_secret_persistent: status.jwt_secret_persistent } : {}),
    ...(typeof status?.secure_transport === "boolean" ? { secure_transport: status.secure_transport } : {}),
  }
}

export function clearLocalSession() {
  setActiveSyncUser(0)
  clearSyncMemory()
  clearAuthSnapshot()
  clearAuthToken()
  clearBootSession()
  void syncWidgetBundle(null)
  void client.cancelQueries({ queryKey: ["status"] })
  client.setQueryData<AuthStatus>(["status"], prev => ({
    initialized: prev?.initialized ?? true, authenticated: false, user: null, ...publicEnvironment(prev),
  }))
  client.removeQueries({ predicate: q => q.queryKey[0] !== "status" })
}

export const saveServer = (url: string) => replaceServer(() => connect(url))
export const saveLocalServer = () => replaceServer(connectLocal)

async function replaceServer(apply: () => Promise<void>) {
  const version = sessionVersion()
  return withLedgerReplacement(async () => {
    if (principalId()) await checkQueue(server(), principalId())
    assertSession(version)
    if (document.querySelector('[data-slot="dialog-content"]')) throw Error("请先完成账本草稿，再更换服务器")
    await apply()
  })
}

export async function submitAuth(
  initialized: boolean,
  payload: { username: string; password: string },
  onVerified?: () => void,
) {
  const path = initialized ? "auth/login" : "auth/init"
  const result = (await api(path, "POST", payload)) as AuthSession
  resetSessionDisplay()
  const version = sessionVersion()
  await client.cancelQueries()
  client.removeQueries({ predicate: q => q.queryKey[0] !== "status" })
  assertSession(version)
  writeLastUsername(result?.user?.username || payload.username)
  if (!initialized) {
    clearProgress()
    writeSetupStep("starter")
  }
  onVerified?.()
  const ym = monthISO()
  const reduced =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
  const pause =
    reduced || import.meta.env.MODE === "test"
      ? Promise.resolve()
      : new Promise<void>((resolve) => setTimeout(resolve, 120))
  const [prefRes, statusRes] = await Promise.allSettled([
    client.fetchQuery({ queryKey: ["preferences"], queryFn: () => api("auth/preferences") as Promise<Preferences> }),
    api("auth/status") as Promise<AuthStatus>,
    client.fetchQuery({ queryKey: [`widgets/bundle?month=${ym}`], queryFn: () => api(`widgets/bundle?month=${ym}`) }),
    pause,
  ])
  assertSession(version)
  // 登录响应只包含用户和令牌。环境信息取自同一会话的状态接口，断网时仅沿用本站公开字段。
  const status = statusRes.status === "fulfilled" ? statusRes.value : client.getQueryData<AuthStatus>(["status"])
  const nextStatus: AuthStatus = { initialized: true, authenticated: true, user: result.user, ...environment(status) }
  if (prefRes.status === "fulfilled" && prefRes.value) {
    const p = prefRes.value
    writeBootPrefs(p)
    const sysDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches
    applyThemeDom({
      theme: p.theme,
      accent: p.accent,
      colorTheme: p.color_theme,
      mode: p.color_mode,
      dark: p.color_mode === "system" ? sysDark : p.color_mode === "dark",
      title: p.brand_title,
    })
  }
  writeBootAuth(nextStatus)
  client.setQueryData(["status"], nextStatus)
  prefetchPrimaryRoutes(client, ym)
  return result
}
