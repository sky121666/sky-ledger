import { client, defaultPreferences, monthISO } from "@/core"
import { applyThemeDom, prefetchPrimaryRoutes, readBootPrefs, writeBootAuth, writeBootPrefs } from "@/lib/bootCache"
import { api, connect, native, server } from "@/platform/bridge"
import type { AuthSession, AuthStatus, Preferences } from "@/types/api"

export function readBrandTitle(): string {
  return readBootPrefs()?.brand_title ?? defaultPreferences.brand_title
}

export function writeColorMode(dark: boolean): void {
  writeBootPrefs({
    ...(readBootPrefs() ?? defaultPreferences),
    color_mode: dark ? "dark" : "light",
  })
}

export function getSavedServer() {
  return server()
}

export function saveServer(url: string) {
  connect(url.trim())
}

export async function submitAuth(
  initialized: boolean,
  payload: { username: string; password: string },
) {
  const path = initialized ? "auth/login" : "auth/init"
  const result = (await api(path, "POST", payload)) as AuthSession
  if (native && result?.token) {
    sessionStorage.setItem("token", result.token)
  }
  const nextStatus: AuthStatus = {
    initialized: true,
    authenticated: true,
    user: result.user,
  }
  const ym = monthISO()
  const [prefRes] = await Promise.allSettled([
    client.fetchQuery({ queryKey: ["preferences"], queryFn: () => api("auth/preferences") as Promise<Preferences> }),
    client.fetchQuery({ queryKey: [`widgets/bundle?month=${ym}`], queryFn: () => api(`widgets/bundle?month=${ym}`) }),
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
