import { save, run } from "@/core"
import { api, syncWidgetBundle } from "@/platform/bridge"
import { useConfirm } from "@/components/ui"

export function logout() {
  return run(async () => {
    await api("auth/logout", "POST")
    sessionStorage.removeItem("token")
    await syncWidgetBundle(null)
    location.reload()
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
export function testProvider(id: number): Promise<{ ok: boolean; latency_ms: number; message: string }> {
  return api(providers + "/" + id + "/test", "POST", {})
}
