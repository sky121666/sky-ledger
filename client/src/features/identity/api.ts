import { client, defaultPreferences } from "@/core"
import { readBootPrefs, writeBootAuth, writeBootPrefs } from "@/lib/bootCache"
import { api, connect, native, server } from "@/platform/bridge"
import type { AuthSession, AuthStatus } from "@/types/api"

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
  writeBootAuth(nextStatus)
  client.setQueryData(["status"], nextStatus)
  void client.invalidateQueries()
  return result
}
