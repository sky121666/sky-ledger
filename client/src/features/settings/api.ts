import { clearBootSession } from "@/lib/bootCache"
import { client, save, run } from "@/core"
import { api, clearAuthSnapshot, clearAuthToken, setActiveSyncUser, syncWidgetBundle } from "@/platform/bridge"
import { clearSyncMemory } from "@/platform/syncQueue"
import { useConfirm } from "@/components/ui"

export function logout() {
  return run(async () => {
    await api("auth/logout", "POST")
    setActiveSyncUser(0)
    clearSyncMemory()
    clearAuthSnapshot()
    clearAuthToken()
    clearBootSession()
    void client.cancelQueries({ queryKey: ["status"] })
    client.setQueryData(["status"], { initialized: true, authenticated: false, user: null })
    client.removeQueries({ type: "inactive" })
    await syncWidgetBundle(null)
  })
}
export function useDeleteEntry() {
  const ask = useConfirm()
  return async (path: string, name: string, close: () => void) => {
    if (await ask({ title: "删除「" + name + "」？", destructive: true, confirmLabel: "删除" }))
      await save(path, undefined, "DELETE", close)
  }
}
export const providers = "ai/providers"
export interface ModelOption {
  id: string
  name?: string
}
export type ModelDiscoveryKind = "chat" | "all"
export function discoverModels(input: {
  provider_id?: number
  base_url: string
  api_key?: string
  kind?: ModelDiscoveryKind
  allow_private_ip: boolean
}): Promise<{ models: ModelOption[] }> {
  return api(providers + "/discover", "POST", input)
}
export function testProvider(id: number): Promise<{ ok: boolean; latency_ms: number; message: string }> {
  return api(providers + "/" + id + "/test", "POST", {})
}
