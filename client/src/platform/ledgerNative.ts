import { Capacitor, registerPlugin } from "@capacitor/core"

export type SaveStatus = "saved" | "shared" | "cancelled"
export type PendingSharePayload = { text: string; created_at: string }
type FilePart = { name: string; mimeType: string; base64: string } & (
  { id?: never } | { id: string; index: number; final: boolean; abort?: boolean }
)

export const android = Capacitor.getPlatform?.() === "android"
export const ledgerPlugin = registerPlugin<{
  haptic: (args: { style: "light" | "medium" | "success" }) => Promise<void>
  saveFile: (args: FilePart) => Promise<{ status: SaveStatus | "pending" }>
  printPage: (args: { name: string }) => Promise<{ status: "presented" | "cancelled" }>
  setPendingNotificationScope: (args: { scope: string }) => Promise<void>
  peekPendingNotifications: (args: { scope: string }) => Promise<{ scope: string; items: unknown[] }>
  ackPendingNotifications: (args: { scope: string; hashes: string[] }) => Promise<void>
  syncWidgetBundle: (args: { json: string }) => Promise<void>
  authenticateBiometric: () => Promise<{ authenticated: boolean }>
  consumePendingShare?: () => Promise<PendingSharePayload>
}>("LedgerWidget")

export async function consumePendingShare(): Promise<PendingSharePayload | null> {
  if (Capacitor.getPlatform?.() !== "ios") return null
  try {
    const result = await ledgerPlugin.consumePendingShare?.()
    const text = typeof result?.text === "string" ? result.text.trim() : ""
    if (!text) return null
    return { text, created_at: typeof result?.created_at === "string" ? result.created_at : "" }
  } catch {
    return null
  }
}

// 一次只允许一个绑定请求在途。等待期间失效的旧监听不能覆盖新身份。
let binding = Promise.resolve()
function enqueue(operation: () => Promise<void>) {
  const next = binding.then(operation)
  binding = next.catch(() => undefined)
  return next
}

export function bindPaymentScope(scope: string, current: () => boolean) {
  return enqueue(async () => {
    if (android && current()) await ledgerPlugin.setPendingNotificationScope({ scope })
  })
}

export function clearPaymentScope() {
  if (!android) return Promise.resolve()
  return enqueue(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await ledgerPlugin.setPendingNotificationScope({ scope: "" })
        return
      } catch {
        if (attempt === 1) throw Error("未能解除支付提醒绑定，请稍后重试")
      }
    }
  })
}
