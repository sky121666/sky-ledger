import { Capacitor, registerPlugin } from "@capacitor/core"

type LedgerAndroid = {
  setAppearance: (options: { mode?: "system" | "light" | "dark"; dark: boolean; theme: "stone" | "zinc" }) => Promise<void>
  requestLocalNetwork: () => Promise<{ granted: boolean }>
}

const plugin = Capacitor.getPlatform?.() === "android" ? registerPlugin<LedgerAndroid>("LedgerAndroid") : undefined

export async function syncAndroidAppearance(dark: boolean, theme?: string, mode?: "system" | "light" | "dark") {
  try {
    await plugin?.setAppearance({ ...(mode && { mode }), dark, theme: theme === "zinc" ? "zinc" : "stone" })
  } catch {
    // Older native shells may lack this plugin. Keep the web theme usable.
  }
}

// A reload can return to the connection/lock screen before any user preferences are applied.
if (plugin && typeof document !== "undefined") {
  const { dark, theme } = document.documentElement.dataset
  void syncAndroidAppearance(dark === "true", theme)
}

function localIPv4(first: number, second: number) {
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) || (first === 169 && second === 254)
}

function localHost(origin: string) {
  // URL canonicalizes IP literals, including short IPv4 and IPv4-mapped IPv6.
  const host = new URL(origin).hostname.replace(/\.$/, "")
  if (/\.(local|lan|home\.arpa)$/.test(host)) return true
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [first, second] = host.split(".").map(Number)
    return localIPv4(first, second)
  }
  const mapped = host.match(/^\[::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}\]$/)
  if (mapped) {
    const prefix = parseInt(mapped[1], 16)
    return localIPv4(prefix >> 8, prefix & 255)
  }
  return /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host)
}

let prompt: Promise<{ granted: boolean }> | undefined

// Only explicit server probes may reach this method. A cancelled probe cannot dismiss a system prompt.
export function requestAndroidLan(origin: string) {
  if (!plugin || !localHost(origin)) return
  return prompt ??= plugin.requestLocalNetwork().finally(() => { prompt = undefined })
}
