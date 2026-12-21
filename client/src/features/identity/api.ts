import { client, defaultPreferences, monthISO } from "@/core"
import {
  applyThemeDom,
  prefetchPrimaryRoutes,
  readBootPrefs,
  readLastUsername,
  writeBootAuth,
  writeBootPrefs,
  writeLastUsername,
} from "@/lib/bootCache"
import { api, connect, native, server, setActiveSyncUser, setAuthToken } from "@/platform/bridge"
import type { AuthSession, AuthStatus, Preferences } from "@/types/api"

export { normalizeServerUrl, probeServer } from "@/platform/bridge"
export { readLastUsername, writeLastUsername }

const SETUP_STEP_KEY = "sky_setup_step"
export type SetupStep = "starter" | "done" | null

export function readSetupStep(): SetupStep {
  if (typeof sessionStorage === "undefined") return null
  const v = sessionStorage.getItem(SETUP_STEP_KEY)
  return v === "starter" || v === "done" ? v : null
}

export function writeSetupStep(step: SetupStep): void {
  if (typeof sessionStorage === "undefined") return
  if (step) sessionStorage.setItem(SETUP_STEP_KEY, step)
  else sessionStorage.removeItem(SETUP_STEP_KEY)
  if (typeof window !== "undefined") window.dispatchEvent(new Event("sky-setup-step"))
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

export function saveServer(url: string) {
  connect(url)
}

export async function submitAuth(
  initialized: boolean,
  payload: { username: string; password: string },
  onVerified?: () => void,
) {
  const path = initialized ? "auth/login" : "auth/init"
  const result = (await api(path, "POST", payload)) as AuthSession
  if (native && result?.token) {
    setAuthToken(result.token)
  }
  if (result?.user?.id) setActiveSyncUser(result.user.id)
  writeLastUsername(result?.user?.username || payload.username)
  if (!initialized) writeSetupStep("starter")
  onVerified?.()
  const prevStatus = client.getQueryData<AuthStatus>(["status"])
  const nextStatus: AuthStatus = {
    initialized: true,
    authenticated: true,
    user: result.user,
    ...(prevStatus?.db_driver ? { db_driver: prevStatus.db_driver } : {}),
    ...(typeof prevStatus?.encryption_enabled === "boolean" ? { encryption_enabled: prevStatus.encryption_enabled } : {}),
  }
  const ym = monthISO()
  const reduced =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
  const pause =
    reduced || import.meta.env.MODE === "test"
      ? Promise.resolve()
      : new Promise<void>((resolve) => setTimeout(resolve, 120))
  const [prefRes] = await Promise.allSettled([
    client.fetchQuery({ queryKey: ["preferences"], queryFn: () => api("auth/preferences") as Promise<Preferences> }),
    client.fetchQuery({ queryKey: [`widgets/bundle?month=${ym}`], queryFn: () => api(`widgets/bundle?month=${ym}`) }),
    pause,
  ])
  if (prefRes.status === "fulfilled" && prefRes.value) {
    const p = prefRes.value
    writeBootPrefs(p)
    const sysDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches
    applyThemeDom({
      theme: p.theme,
      accent: p.accent,
      dark: p.color_mode === "system" ? sysDark : p.color_mode === "dark",
      title: p.brand_title,
    })
  }
  writeBootAuth(nextStatus)
  client.setQueryData(["status"], nextStatus)
  prefetchPrimaryRoutes(client, ym)
  return result
}
