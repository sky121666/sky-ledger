declare global {
  interface Window {
    mygo?: {
      platform: string
      call: (method: string, ...args: unknown[]) => Promise<unknown>
      on: (event: string, fn: (payload: unknown) => void) => () => void
    }
    __SKY_LOCAL_API__?: string
  }
}

export const isDesktop = () => typeof window !== "undefined" && Boolean(window.mygo)
export const desktopLocalApi = () => (typeof window !== "undefined" && window.__SKY_LOCAL_API__?.trim()) || ""
export const hasLocalLedger = () => isDesktop() && Boolean(desktopLocalApi())

export async function syncDesktopAppearance(
  mode: "system" | "light" | "dark", dark: boolean, theme: "stone" | "zinc",
): Promise<void> {
  await window.mygo!.call("Desktop.SetAppearance", mode, dark, theme)
}

export async function syncDesktopWidget(json: string): Promise<void> {
  await window.mygo!.call("Desktop.SyncWidgetBundle", json)
}

export function onDesktopQuick(fn: (mode: "quick" | "ai") => void): (() => void) | undefined {
  if (!isDesktop()) return
  return window.mygo!.on("ledger:quick-add", payload => fn(payload === "ai" ? "ai" : "quick"))
}
