import { client } from "@/core"
import { api, connect, native, server } from "@/platform/bridge"
import type { AuthSession } from "@/types/api"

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
  await client.invalidateQueries()
  return result
}
