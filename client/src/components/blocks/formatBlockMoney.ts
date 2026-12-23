export interface FormatBlockMoneyOptions {
  signed?: boolean
  hidden?: boolean
  decimals?: boolean
  symbol?: boolean
}

export function formatBlockMoney(
  cents: number | null | undefined,
  opts?: FormatBlockMoneyOptions,
): string {
  if (opts?.hidden) return "••••"
  if (typeof cents !== "number" || !Number.isSafeInteger(cents)) return "—"
  const neg = cents < 0
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100).toLocaleString("zh-CN")
  const frac = String(abs % 100).padStart(2, "0")
  const prefix = neg ? "−" : opts?.signed && cents > 0 ? "+" : ""
  const sym = opts?.symbol === false ? "" : "¥"
  const dec = opts?.decimals === false ? "" : `.${frac}`
  return `${prefix}${sym}${whole}${dec}`
}

export function formatCompactCents(cents: number, hidden = false): string {
  if (hidden) return "••"
  if (!Number.isFinite(cents)) return "—"
  const abs = Math.abs(cents) / 100
  if (abs >= 10000) {
    const wan = Math.round(abs / 100) / 100
    return `${wan.toString().replace(/\.00$/, "")}万`
  }
  if (abs === 0) return "0"
  if (Number.isInteger(abs)) return String(abs)
  return abs.toFixed(1).replace(/\.0$/, "")
}
