import { save, run } from "@/core"
import { clearLocalSession } from "@/features/identity"
import { api } from "@/platform/bridge"
import { useConfirm } from "@/components/ui"

export function logout() {
  return run(async () => {
    await api("auth/logout", "POST")
    clearLocalSession()
    return "已退出登录"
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
